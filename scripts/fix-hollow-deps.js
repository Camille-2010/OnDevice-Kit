/**
 * 一次性检查：node_modules 里哪些包「package.json 在、但 main/module 指向的文件不存在」，
 * 直接从 npm registry 拉同版本 tarball 补回去。
 *
 * 背景：本机 safe-delete 钩子会让 yarn 中途崩掉，包目录留下骨架（dist/ 空）。
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const {execFileSync} = require('child_process');

const ROOT = 'F:/pp';
const NM = path.join(ROOT, 'node_modules');

const SEEDS = [
  '@cloudbase/js-sdk',
  '@cloudbase/adapter-rn',
  '@cloudbase/adapter-interface',
];

function readPkg(name) {
  try {
    return JSON.parse(
      fs.readFileSync(path.join(NM, name, 'package.json'), 'utf8'),
    );
  } catch {
    return null;
  }
}

function entryExists(name, pkg) {
  const cands = [pkg.main, pkg.module, pkg.browser, pkg.types].filter(Boolean);
  const jsCands = cands.filter(p => typeof p === 'string');
  if (jsCands.length === 0) {
    return fs.existsSync(path.join(NM, name, 'index.js'));
  }
  return jsCands.some(p => {
    const f = path.join(NM, name, p);
    return fs.existsSync(f);
  });
}

function collectDeps(names, seen = new Set(), out = []) {
  for (const name of names) {
    if (seen.has(name)) {
      continue;
    }
    seen.add(name);
    const pkg = readPkg(name);
    if (!pkg) {
      continue;
    }
    out.push({name, pkg});
    const deps = Object.keys(pkg.dependencies || {});
    if (deps.length) {
      collectDeps(deps, seen, out);
    }
  }
  return out;
}

function download(url, dest) {
  return new Promise((resolve, reject) => {
    const file = fs.createWriteStream(dest);
    https
      .get(url, res => {
        if (res.statusCode !== 200) {
          file.close();
          fs.unlinkSync(dest);
          return reject(new Error(`HTTP ${res.statusCode} ${url}`));
        }
        res.pipe(file);
        file.on('finish', () => file.close(() => resolve(dest)));
      })
      .on('error', err => {
        file.close();
        reject(err);
      });
  });
}

const TMP = path.join(process.env.TEMP || '/tmp', 'nm-refill');

function tarballUrl(name, version) {
  const base = name.startsWith('@') ? name.split('/')[1] : name;
  return `https://registry.npmjs.org/${name}/-/${base}-${version}.tgz`;
}

(async () => {
  fs.mkdirSync(TMP, {recursive: true});
  const all = collectDeps(SEEDS);
  const broken = all.filter(({name, pkg}) => !entryExists(name, pkg));

  console.log(`检查 ${all.length} 个依赖，入口缺失 ${broken.length} 个：`);
  broken.forEach(b => console.log('  -', b.name, b.pkg.version));

  for (const {name, pkg} of broken) {
    const tgz = path.join(TMP, `${name.replace(/[@/]/g, '_')}-${pkg.version}.tgz`);
    await download(tarballUrl(name, pkg.version), tgz);
    const dir = path.join(TMP, 'x');
    fs.rmSync(dir, {recursive: true, force: true});
    fs.mkdirSync(dir, {recursive: true});
    const norm = p => p.replace(/\\/g, '/');
    execFileSync('tar', ['xzf', norm(tgz), '-C', norm(dir), '--force-local']);
    const extracted = path.join(dir, 'package');
    for (const f of fs.readdirSync(extracted)) {
      fs.cpSync(path.join(extracted, f), path.join(NM, name, f), {
        recursive: true,
        force: true,
      });
    }
    const ok = entryExists(name, readPkg(name));
    console.log(`  补全 ${name}@${pkg.version} -> ${ok ? 'OK' : '仍缺入口'}`);
  }

  // 复核
  const stillBroken = collectDeps(SEEDS).filter(
    ({name, pkg}) => !entryExists(name, pkg),
  );
  console.log(stillBroken.length === 0 ? '全部就绪' : `仍缺: ${stillBroken.map(b => b.name)}`);
})();
