/**
 * `@cloudbase/adapter-rn` 没有随包发布类型声明（package.json 里没有 types 字段，
 * dist 也只有 cjs/esm），直接 import 会报 TS2307。
 *
 * 这里补一个最小声明：适配器本体对调用方只是一个「交给
 * `cloudbaseSDK.useAdapters()` 的黑盒对象」，不需要更细的类型。
 */
declare module '@cloudbase/adapter-rn' {
  const adapter: unknown;
  export default adapter;
}
