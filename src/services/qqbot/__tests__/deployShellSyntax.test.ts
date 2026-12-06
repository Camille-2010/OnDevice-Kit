/**
 * 部署/启动命令的 shell 语法回归测试。
 *
 * 这些命令是拼字符串生成的（printf 写脚本、sed 改 package.json、多行诊断），
 * 一个引号写错在 TS 层完全看不出来，到真机上才表现成「启动秒退、日志空白」。
 * bash -n 只解析不执行，能廉价地把这类错误挡在构建之前。
 */
import {
  buildStartDiagnoseCommand,
  buildNapcatInstallCommand,
  buildLauncherScriptCommand,
  buildLoadNapcatCommand,
} from '../deploy';
import {execFileSync} from 'child_process';
import {mkdtempSync, writeFileSync, readFileSync} from 'fs';
import {tmpdir} from 'os';
import {join} from 'path';

const dir = mkdtempSync(join(tmpdir(), 'shchk-'));

function syntaxOk(name: string, cmd: string): string {
  const f = join(dir, `${name}.sh`);
  writeFileSync(f, cmd + '\n');
  // bash -n 只解析不执行
  execFileSync('bash', ['-n', f], {stdio: 'pipe'});
  return f;
}

/**
 * 从 `printf '%s\n' 'a' 'b' ... > f` 里还原出被写入的文件内容。
 * 命令后面可能还跟着 `&& sed -i '...'`，所以截到第一个重定向为止。
 */
function printfPayload(cmd: string): string {
  const head = cmd.slice(0, cmd.indexOf(' > '));
  const quoted = head
    .split("'")
    .filter((_, i) => i % 2 === 1)
    .slice(1);
  return quoted.join('\n') + '\n';
}

it('启动诊断命令语法正确', () => {
  const cmd = buildStartDiagnoseCommand();
  syntaxOk('diag', cmd);
  // 四层验证：xvfb-run 依赖与跟踪 / 直接起 Xvfb / 裸跑 / 走 launcher
  expect(cmd).toContain('xvfb rc=');
  expect(cmd).toContain('sh -x /usr/bin/xvfb-run');
  expect(cmd).toContain('Xvfb :99');
  expect(cmd).toContain('raw rc=');
  expect(cmd).toContain('launcher rc=');
  // QQ 是第 21 秒自己退出的，12 秒窗口会把问题盖住
  expect(cmd).toContain('timeout 40');
  // 默认 QQ 不写 stderr，必须开 Electron 日志才看得到 Chromium 报错
  expect(cmd).toContain('ELECTRON_ENABLE_LOGGING=1');
  expect(cmd).toContain('--enable-logging=stderr');
  // 解包模式最容易缺动态库
  expect(cmd).toContain('ldd /opt/QQ/qq');
  // 旧口径（LD_PRELOAD 注入）已废弃，留着会误导排查方向
  expect(cmd).not.toContain('LD_PRELOAD');
});

it('NapCat 安装命令语法正确', () => {
  syntaxOk('install', buildNapcatInstallCommand());
});

it('launcher.sh 内容与语法正确', () => {
  const cmd = buildLauncherScriptCommand();
  syntaxOk('launcher', cmd);

  const script = printfPayload(cmd);
  const f = join(dir, 'launcher-content.sh');
  writeFileSync(f, script);
  execFileSync('bash', ['-n', f], {stdio: 'pipe'});

  const lines = readFileSync(f, 'utf8').trim().split('\n');
  expect(lines[0]).toBe('#!/bin/bash');
  // 单实例残留清理：QQ 被 kill -9 后锁文件不清理，下一轮会静默自杀
  expect(script).toContain('SingletonLock');
  expect(script).toContain('/dev/shm/qipc_*');
  // 关键：$STD 与 RC 必须原样保留（不能被外层 shell 展开）
  expect(script).toContain('| $STD tee -a /tmp/napcat-run.log');
  expect(script).toContain('RC=${PIPESTATUS[0]}');
  expect(script).toContain('exit $RC');
  // 不再依赖 xvfb-run（它依赖 awk/xauth/mktemp，解包安装时静默失败）
  expect(script).not.toContain('xvfb-run');
  expect(script).toContain('Xvfb :99');
  // 没有 -nolock 时 Xvfb 会因为 PRoot 下 link() 返回 EACCES 直接 Fatal error
  expect(script).toContain('-nolock');
  expect(script).toContain('/tmp/.X11-unix');
  expect(cmd).toContain('chmod +x /opt/napcat-install/launcher.sh');
});

it('loadNapCat.js 是合法 JS，且 import 有 try/catch', () => {
  const cmd = buildLoadNapcatCommand();
  syntaxOk('loadnapcat', cmd);

  const js = printfPayload(cmd);
  const f = join(dir, 'loadNapCat.js');
  writeFileSync(f, js);
  // node --check 只做语法检查
  execFileSync('node', ['--check', f], {stdio: 'pipe'});

  // 没有 try/catch 时，NapCat 加载失败会让 Electron 主进程直接退出，
  // 表现为「静默秒退 + 零日志」——这是最难排查的一类故障。
  expect(js).toContain('try {');
  expect(js).toContain('catch (e)');
  expect(js).toContain('import FAILED');
  expect(js).toContain('/tmp/napcat-load.log');
  expect(js).toContain('fs.existsSync(target)');
  // main 必须真的被改过去
  expect(cmd).toContain('"main": "./loadNapCat.js"');
});
