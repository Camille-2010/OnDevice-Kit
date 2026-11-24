/**
 * 一次性诊断:直连 CloudBase 邮箱验证码接口,把原始报错挖出来。
 * 收件人用 10000@qq.com(腾讯官方系统号),即使成功也不会打扰真人。
 * 用法: node scripts/probe-email-verification.js
 */
require('dotenv').config();

const path = require('path');
const cloudbaseSDK = require(path.join(
  process.cwd(),
  'node_modules/@cloudbase/js-sdk/dist/index.node.cjs.js',
));

const ENV = process.env.CLOUDBASE_ENV_ID;
const KEY = process.env.CLOUDBASE_ACCESS_KEY;
const EMAIL = process.argv[2] || '10000@qq.com';

async function main() {
  if (!ENV || !KEY) {
    console.log('缺少 CLOUDBASE_ENV_ID / CLOUDBASE_ACCESS_KEY');
    process.exit(1);
  }
  console.log('env =', ENV, '| probe email =', EMAIL);
  const app = cloudbaseSDK.init({
    env: ENV,
    region: process.env.CLOUDBASE_REGION || 'ap-shanghai',
    accessKey: KEY,
  });
  const auth = app.auth();

  // 1) 直接打 getVerification(signInWithOtp 的底层)
  try {
    const res = await auth.getVerification({
      email: EMAIL,
      usage: 'email',
      target: 'ANY',
    });
    console.log('getVerification OK:', JSON.stringify(res)?.slice(0, 400));
  } catch (e) {
    console.log('getVerification THREW:', JSON.stringify(
      {
        message: e?.message,
        code: e?.code,
        errno: e?.errno,
        errMsg: e?.errMsg,
        error: e?.error?.message,
        raw: String(e).slice(0, 300),
      },
      null,
      1,
    ));
  }

  // 2) 走高层 signInWithOtp(和我们 App 里同款调用)
  try {
    const res = await auth.signInWithOtp({
      email: EMAIL,
      options: {shouldCreateUser: true},
    });
    console.log(
      'signInWithOtp resp:',
      JSON.stringify({
        hasVerifyOtp: typeof res?.data?.verifyOtp === 'function',
        error: res?.error?.message ?? res?.error ?? null,
      }),
    );
  } catch (e) {
    console.log('signInWithOtp THREW:', String(e?.message ?? e).slice(0, 300));
  }
}

main().finally(() => process.exit(0));
