import {
  ONEBOT_CONFIG,
  QQ_DEPENDENCIES,
  buildCopyQrcodeCommand,
  buildDepsCommand,
  buildDepsExtractCommand,
  buildDepsPrepareCommand,
  buildDepsBatchCommand,
  buildEnvInstalledCommand,
  buildLoginCheckCommand,
  buildNapcatInstallCommand,
  buildQqInstallCommand,
  buildQqInstallExtractCommand,
  QRCODE_CONTAINER_PATH,
  buildWriteConfigCommand,
  containerResourcePath,
  downloadPhaseOf,
  hasCompleteBytes,
  isLoggedIn,
  overallPercent,
  parseDpkgFixResult,
  publicResourcePath,
  qrcodeCopied,
  qrcodePath,
  resourcePath,
} from '../deploy';

describe('qqbot deploy 纯逻辑', () => {
  it('资源 key 映射到正确的下载阶段', () => {
    expect(downloadPhaseOf('rootfs')).toBe('download-rootfs');
    expect(downloadPhaseOf('qqDeb')).toBe('download-qq');
    expect(downloadPhaseOf('napcatPack')).toBe('install-napcat');
  });

  it('运行时资源与二维码都在 App 私有目录，不再依赖公共 Download', () => {
    expect(resourcePath('rootfs')).toContain('/qqbot/home/res/');
    expect(containerResourcePath('qqDeb')).toBe(
      '/root/home/res/linuxqq_3.2.34-53644_arm64.deb',
    );
    expect(containerResourcePath('napcatPack')).toBe(
      '/root/home/res/qqbot-termux-repo.tar.gz',
    );
    expect(qrcodePath()).toContain('/qqbot/home/qqbot-qr.png');
    expect(QRCODE_CONTAINER_PATH).toBe('/root/home/qqbot-qr.png');
    // 公共 Download 只作为手动导入入口，不能出现在运行时路径里。
    expect(publicResourcePath('rootfs')).toContain(
      'ubuntu-base-24.04.5-base-arm64.tar.gz',
    );
    expect(publicResourcePath('rootfs')).not.toBe(resourcePath('rootfs'));
  });

  it('下载字节完整性判断用最小阈值', () => {
    expect(hasCompleteBytes('rootfs', 20 * 1024 * 1024)).toBe(true);
    expect(hasCompleteBytes('rootfs', 19 * 1024 * 1024)).toBe(false);
    expect(hasCompleteBytes('qqDeb', Number.NaN)).toBe(false);
  });

  it('总百分比随阶段单调递增且封顶 100', () => {
    expect(overallPercent('idle')).toBe(0);
    expect(overallPercent('check')).toBe(2);
    expect(overallPercent('download-rootfs')).toBeLessThan(
      overallPercent('download-qq'),
    );
    expect(overallPercent('done')).toBe(100);
    expect(overallPercent('install-qq', 5)).toBeLessThanOrEqual(100);
  });

  it('依赖按批组织，命令带重试与国内源参数', () => {
    expect(QQ_DEPENDENCIES.length).toBeGreaterThanOrEqual(4);
    const cmd = buildDepsCommand();
    expect(cmd).toContain('apt-get');
    expect(cmd).toContain('Acquire::Retries=4');
    expect(cmd).toContain('xvfb');
    expect(cmd).toContain('libgtk-3-0t64');
    expect(cmd).not.toContain('maibot');
    // 真机排障：apt update 退出码会假成功，必须真查索引 + 多镜像 fallback
    expect(cmd).toContain('var/lib/apt/lists/*_Packages*');
    expect(cmd).toContain('apt-cache policy xvfb');
    expect(cmd).toContain('Candidate: [0-9]');
    expect(cmd).toContain('mirrors.tuna.tsinghua.edu.cn/ubuntu-ports');
    expect(cmd).toContain('ports.ubuntu.com/ubuntu-ports');
    expect(cmd).toContain('exit 3');
    // 重试全失败要显式 return 1，不能让末尾 sleep 把退出码冲成 0
    expect(cmd).toContain('return 1');
    expect(cmd).toContain('UPDATE_OK=1');
    // 回归护栏：镜像 fallback 必须是真 for 循环里的 break，
    // 不能退回 map(url=>'...break...').join(';')（break 被摊平后无效）。
    expect(cmd).toMatch(/for MIRROR in[^\n]+do[\s\S]*UPDATE_OK=1; break; fi[\s\S]*\ndone/);
    // 真机 2026-11-28：rootfs 残留 dpkg 半配置状态会让 apt install 反复报
    // "dpkg was interrupted"，必须先 --configure -a 修复 + noninteractive。
    expect(cmd).toContain('dpkg --configure -a');
    expect(cmd).toContain('DEBIAN_FRONTEND=noninteractive');
    // 修复必须排在 apt-get update / install 之前，否则来不及救。
    expect(cmd.indexOf('dpkg --configure -a')).toBeLessThan(cmd.indexOf('UPDATE_OK=0'));
    // 真机 2026-11-28：整条 20 分钟黑盒命令卡住无进度，拆成「准备源 + 逐批」，
    // 每批自带重试函数（独立 shell），失败能定位到具体哪批。
    expect(buildDepsPrepareCommand()).toContain('UPDATE_OK=0');
    expect(buildDepsPrepareCommand()).toContain('dpkg --configure -a');
    expect(buildDepsPrepareCommand()).not.toContain('b() {'); // 批次函数不混进准备阶段
    expect(buildDepsBatchCommand(0)).toContain('b() {');
    expect(buildDepsBatchCommand(0)).toContain(QQ_DEPENDENCIES[0][0]);
    expect(buildDepsBatchCommand(1)).toContain(QQ_DEPENDENCIES[1][0]);
  });

  it('proot 容器里放 policy-rc.d，避免 postinst 调 invoke-rc.d 把 dpkg 打断', () => {
    // 真机 2026-11-28：第 1/4 批（ca-certificates/xvfb…）postinst 调
    // invoke-rc.d，PRoot 无 systemd → dpkg 以 code 2 中断，之后所有批次都
    // 报 "dpkg was interrupted"。policy-rc.d 让 invoke-rc.d 以 101 优雅退出。
    const prepare = buildDepsPrepareCommand();
    expect(prepare).toContain('/usr/sbin/policy-rc.d');
    expect(prepare).toContain('exit 101');
    // 必须排在 dpkg --configure -a 之前：先掐掉服务自启，再修半配置状态
    expect(prepare.indexOf('policy-rc.d')).toBeLessThan(
      prepare.indexOf('dpkg --configure -a'),
    );

    // 单批命令也要自带（用户跳过准备阶段单独重试某批时同样成立）
    const batch = buildDepsBatchCommand(2);
    expect(batch).toContain('/usr/sbin/policy-rc.d');
    expect(batch).toContain('DEBIAN_FRONTEND=noninteractive');

    // QQ 的 deb 安装同样有 postinst
    expect(buildQqInstallCommand()).toContain('/usr/sbin/policy-rc.d');
  });

  it('批次重试之间先自愈 dpkg，否则真正的首错会被 "interrupted" 盖掉', () => {
    const batch = buildDepsBatchCommand(0);
    // 自愈必须落在 for 重试循环体内（return 0 之后、循环结束之前）
    const loop = batch.slice(batch.indexOf('b() {'));
    expect(loop).toContain('dpkg --configure -a');
    const healAt = loop.indexOf('dpkg --configure -a');
    const retryAt = loop.indexOf('return 0');
    expect(retryAt).toBeGreaterThan(-1);
    expect(healAt).toBeGreaterThan(retryAt);
    expect(loop.indexOf('return 1')).toBeGreaterThan(healAt);
  });

  it('准备阶段显式回传 dpkg 修复结果，供上层决定要不要重解压 rootfs', () => {
    const cmd = buildDepsPrepareCommand();
    expect(cmd).toContain('DPKG_OK=1');
    expect(cmd).toContain('DPKG_OK=0');
    // 修不回来时要把日志尾部打出来，否则原因又消失了
    expect(cmd).toContain('tail -n 20 /tmp/dpkgfix.log');

    // 解析：只有**最后一次**标记为 0 才算坏
    expect(parseDpkgFixResult('DPKG_OK=1\n')).toBe(true);
    expect(parseDpkgFixResult('')).toBe(true); // 老输出没有标记时不误判
    expect(parseDpkgFixResult('DPKG_OK=0\nE: 某个包配置失败')).toBe(false);
    // 先失败、重建 dpkg 目录后成功 → 应判为已修好
    expect(
      parseDpkgFixResult('DPKG_OK=0\nDPKG_REBUILD_OK\nDPKG_OK=1\n'),
    ).toBe(true);
  });

  it('dpkg 数据库写不进去时先放开权限（真机 Permission denied 回归）', () => {
    // 真机 2026-11-28：dpkg 报
    //   "error creating new backup file '/var/lib/dpkg/status-old': Permission denied"
    // 之后永远停在 "was interrupted"，--configure -a 也修不回来。
    // 现场 ls 显示目录 0733（写权限齐全）→ 不是普通模式位问题，
    // 所以除了 chmod，还要删掉可再生的 status-old/status-new。
    for (const cmd of [
      buildDepsPrepareCommand(),
      buildDepsBatchCommand(0),
      buildQqInstallCommand(),
    ]) {
      expect(cmd).toContain('/var/lib/dpkg');
      expect(cmd).toMatch(/chmod -R a\+rwX[^\n]*\/var\/lib\/dpkg/);
    }
    // 用 a 位而不是 u 位：容器里真实身份未必是属主，只有 a 位一定放开。
    expect(buildDepsPrepareCommand()).not.toContain('chmod -R u+rwX');
    // 权限修复必须排在 dpkg 修复之前，否则 --configure -a 一样写不进去
    const prepare = buildDepsPrepareCommand();
    expect(prepare.indexOf('chmod -R a+rwX')).toBeLessThan(
      prepare.indexOf('dpkg --configure -a'),
    );
  });

  it('环境完整性检查覆盖 QQ / NapCat / OneBot 配置三件套', () => {
    const cmd = buildEnvInstalledCommand();
    expect(cmd).toContain("dpkg-query -W -f='${Status}' linuxqq");
    expect(cmd).toContain('/opt/napcat-install/launcher.sh');
    expect(cmd).toContain('/opt/napcat-install/napcat/config/onebot11.json');
    // 解包安装（dpkg -x）不写数据库，dpkg-query 永远查不到，必须留文件兜底，
    // 否则解包模式装完 QQ 也会被判「未安装」，每次点启动白跑一遍部署。
    expect(cmd).toContain('test -x /usr/bin/qq');
    expect(cmd).toContain('echo yes');
    expect(cmd).toContain('echo no');
  });

  it('备选路径：只下载 + 只解包，全程不碰 dpkg 数据库', () => {
    const deps = buildDepsExtractCommand();
    // 只下载，不安装
    expect(deps).toContain('--download-only');
    // 解包用 dpkg -x，绝不能出现 dpkg -i / apt-get install（不带 --download-only）
    expect(deps).toContain('dpkg -x');
    expect(deps).not.toMatch(/dpkg -i /);
    // 解包后要刷新动态库缓存，否则新装的库找不到
    expect(deps).toContain('ldconfig');
    // 关键库抽查：缺了要提前失败，别等 launcher 秒退
    expect(deps).toContain('libgtk-3.so.0');
    expect(deps).toContain('exit 11');

    const qq = buildQqInstallExtractCommand();
    expect(qq).toContain('dpkg -x');
    expect(qq).not.toMatch(/dpkg -i /);
    // launcher.sh 靠 PATH 找 qq，必须补 /usr/bin/qq 软链
    expect(qq).toContain('ln -sf "$QQBIN" /usr/bin/qq');
    expect(qq).toContain('exit 5');
  });

  it('QQ 安装命令用 dpkg + apt -f 兜底', () => {
    const cmd = buildQqInstallCommand();
    expect(cmd).toContain('dpkg -i');
    expect(cmd).toContain('linuxqq_3.2.34-53644_arm64.deb');
    expect(cmd).toContain('install -y -f');
    expect(cmd).toContain('dpkg-query');
    expect(cmd).toContain('exit 5');
    expect(cmd).toContain('/root/home/res/linuxqq_3.2.34-53644_arm64.deb');
    expect(cmd).not.toContain('/sdcard/Download');
  });

  it('NapCat 只从离线包取 payload，不装麦麦', () => {
    const cmd = buildNapcatInstallCommand();
    expect(cmd).toContain('--strip-components=2');
    expect(cmd).toContain('qqbot-termux/payload/napcat-install');
    expect(cmd).toContain('/opt/napcat-install');
    expect(cmd).toContain('/root/home/res/qqbot-termux-repo.tar.gz');
    expect(cmd).not.toContain('/sdcard/Download');
    expect(cmd).not.toContain('maibot');
  });

  it('OneBot 配置是 127.0.0.1:3001 正向 WS、array 格式、无 token', () => {
    const ws = ONEBOT_CONFIG.network.websocketServers[0];
    expect(ws.host).toBe('127.0.0.1');
    expect(ws.port).toBe(3001);
    expect(ws.enable).toBe(true);
    expect(ws.messagePostFormat).toBe('array');
    expect(ws.token).toBe('');
    expect(ONEBOT_CONFIG.network.websocketClients).toEqual([]);
  });

  it('写配置命令用 heredoc，内容就是 OneBot 配置', () => {
    const cmd = buildWriteConfigCommand();
    expect(cmd).toContain("<<'QQBOT_EOF'");
    expect(cmd).toContain('"port":3001');
    expect(cmd).toContain('QQBOT_EOF');
  });

  it('二维码与登录判断只看 yes 输出', () => {
    expect(
      qrcodeCopied({code: 0, stdout: 'yes\n', stderr: '', timedOut: false}),
    ).toBe(true);
    expect(
      qrcodeCopied({code: 0, stdout: 'no\n', stderr: '', timedOut: false}),
    ).toBe(false);
    expect(
      isLoggedIn({code: 0, stdout: 'yes\n', stderr: '', timedOut: false}),
    ).toBe(true);
    expect(
      isLoggedIn({code: 0, stdout: 'no\n', stderr: '', timedOut: false}),
    ).toBe(false);
  });

  it('二维码与登录检查命令正确', () => {
    expect(buildCopyQrcodeCommand()).toContain('napcat/cache/qrcode.png');
    expect(buildCopyQrcodeCommand()).toContain('/root/home/qqbot-qr.png');
    expect(buildCopyQrcodeCommand()).not.toContain('/sdcard/Download');
    // 真机坑：QQ 配置目录一启动就存在，不能当登录信号；必须探 3001 端口
    const cmd = buildLoginCheckCommand();
    expect(cmd).toContain('/dev/tcp/127.0.0.1/3001');
    expect(cmd).not.toContain('.config/QQ');
  });
});
