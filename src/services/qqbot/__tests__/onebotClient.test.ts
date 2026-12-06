/**
 * OneBotClient 连接生命周期测试。
 * 重点覆盖三个「显示已连接却收不到消息 / 幽灵重连」的回归点。
 */
import {OneBotClient, type SocketLike} from '../onebot';

class FakeSocket implements SocketLike {
  onopen: ((ev?: unknown) => void) | null = null;
  onmessage: ((ev: {data?: unknown}) => void) | null = null;
  onclose: ((ev?: unknown) => void) | null = null;
  onerror: ((ev?: unknown) => void) | null = null;
  readyState = 0;
  sent: string[] = [];
  closeCount = 0;
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  send(data: string): void {
    this.sent.push(data);
  }
  close(): void {
    this.closeCount += 1;
    this.readyState = 3;
  }
  push(data: string): void {
    this.onmessage?.({data});
  }
}

function makeClient() {
  const sockets: FakeSocket[] = [];
  const statuses: string[] = [];
  const logs: string[] = [];
  const factory = () => {
    const s = new FakeSocket();
    sockets.push(s);
    return s;
  };
  const client = new OneBotClient(
    'ws://127.0.0.1:3001',
    {
      onMessage: () => {},
      onStatus: st => statuses.push(st),
      onLog: line => logs.push(line),
    },
    factory,
  );
  return {client, sockets, statuses, logs};
}

describe('OneBotClient 连接生命周期', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('connect 会清掉上一次排队的重连定时器（无幽灵重连）', () => {
    const {client, sockets} = makeClient();
    client.connect();
    sockets[0].open();
    sockets[0].onclose?.(); // 触发一次自动重连排队
    expect(jest.getTimerCount()).toBeGreaterThan(0);

    // 用户手动再点连接：connect() 会清掉旧的重连 timer
    client.connect();
    expect(sockets).toHaveLength(2);
    jest.advanceTimersByTime(60000);
    // 没有幽灵重连产生第三个 socket（新 socket 尚未 open，也不会心跳）
    expect(sockets).toHaveLength(2);
  });

  it('onerror 也会排重连（onerror 为终态时不至于永久卡住）', () => {
    const {client, sockets} = makeClient();
    client.connect();
    sockets[0].onerror?.();
    jest.advanceTimersByTime(1000);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
  });

  it('心跳连续无回应判定假死，主动断开并重连', () => {
    const {client, sockets} = makeClient();
    client.connect();
    sockets[0].open();
    // 30s 一拍：第 1 拍发出心跳，第 2/3/4 拍各计一次无 ack，第 4 拍（120s）判定假死
    jest.advanceTimersByTime(120000);
    expect(sockets[0].closeCount).toBeGreaterThanOrEqual(1);
    // 假死判定后会排 1 秒重连 timer，推进它
    jest.advanceTimersByTime(2000);
    expect(sockets.length).toBeGreaterThanOrEqual(2);
  });

  it('心跳收到 ack 不会误判假死', () => {
    const {client, sockets} = makeClient();
    client.connect();
    sockets[0].open();
    for (let i = 0; i < 4; i += 1) {
      jest.advanceTimersByTime(30000);
      // 回一个带当前 heartbeat echo 的 ack
      const last = sockets[0].sent[sockets[0].sent.length - 1];
      const echo = JSON.parse(last).echo;
      sockets[0].push(JSON.stringify({retcode: 0, echo}));
    }
    expect(sockets).toHaveLength(1); // 没有被迫重连
  });

  it('disconnect 后不再自动重连', () => {
    const {client, sockets} = makeClient();
    client.connect();
    sockets[0].open();
    client.disconnect();
    jest.advanceTimersByTime(120000);
    expect(sockets).toHaveLength(1);
  });

  it('send_msg 的 ack 报错时记日志（不再静默丢消息）', () => {
    const {client, sockets, logs} = makeClient();
    client.connect();
    sockets[0].open();
    sockets[0].push(JSON.stringify({retcode: 1400, message: '群号不存在', echo: 'qb-123'}));
    expect(logs.some(l => l.includes('发送失败') && l.includes('1400'))).toBe(true);
  });

  it('心跳假死确实先发出 get_status 心跳包', () => {
    const {client, sockets} = makeClient();
    client.connect();
    sockets[0].open();
    jest.advanceTimersByTime(30000);
    const heartbeats = sockets[0].sent.map(s => JSON.parse(s)).filter(o => o.action === 'get_status');
    expect(heartbeats.length).toBeGreaterThan(0);
  });
});
