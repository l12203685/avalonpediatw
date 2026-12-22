import { describe, it, expect } from 'vitest';
import { gzipSync } from 'zlib';
import { PearlBus, parseBusCommand, etaText, field, BUS_BASE } from '../bots/pearl/bus';
import { parseCommand } from '../bots/pearl/life';

const gz = (o: unknown) => gzipSync(Buffer.from(JSON.stringify(o)));
const files: Record<string, Buffer> = {
  'GetRoute.gz': gz({ EssentialInfo: {}, BusInfo: [{ Id: 10, nameZh: '226', departureZh: '劍潭', destinationZh: '捷運市府站' }] }),
  'GetStop.gz': gz({ BusInfo: [
    { Id: 1, routeId: 10, nameZh: '中山國小', goBack: '0', seqNo: 5 },
    { Id: 2, routeId: 10, nameZh: '中山國小', goBack: '1', seqNo: 20 },
    { Id: 3, routeId: 10, nameZh: '民生東路', goBack: '0', seqNo: 6 },
  ] }),
  'GetEstimateTime.gz': gz({ BusInfo: [
    { RouteID: 10, StopID: 1, EstimateTime: '185', GoBack: '0' },
    { RouteID: 10, StopID: 2, EstimateTime: '-1', GoBack: '1' },
  ] }),
};
const fetchImpl = (async (url: string) => {
  const name = url.replace(`${BUS_BASE}/`, '');
  const buf = files[name];
  return { ok: !!buf, status: buf ? 200 : 404, arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) };
}) as unknown as typeof fetch;

describe('PearlBus', () => {
  it('parses commands', () => {
    expect(parseBusCommand('/公車 226 中山國小')).toEqual({ kind: 'bus', route: '226', stop: '中山國小' });
    expect(parseBusCommand('/公車 226')).toEqual({ kind: 'bus', route: '226', stop: '' });
    expect(parseBusCommand('公車 226這邊的全家')).toBeNull();
    expect(parseCommand('公車到站 226 中山國小')).toMatchObject({ kind: 'bus' });
    expect(etaText('185')).toBe('3 分');
    expect(etaText('30')).toBe('進站中');
    expect(etaText('-3')).toBe('末班已過');
    expect(field({ routeID: 'x' }, 'RouteID')).toBe('x');
  });

  it('answers both directions', async () => {
    const bus = new PearlBus({ sheets: { readValues: async () => [['bus_default_stops', '226=中山國小']] }, fetchImpl });
    expect(await bus.query('226', '')).toBe('226 中山國小\n- 往捷運市府站：3 分\n- 往劍潭：尚未發車');
    expect(await bus.query('999', '中山國小')).toContain('找不到 999');
    expect(await bus.query('226', '台北車站')).toContain('沒有「台北車站」');
  });

  it('asks for a stop when none is set', async () => {
    const bus = new PearlBus({ sheets: { readValues: async () => [] }, fetchImpl });
    expect(await bus.query('226', '')).toBe('要哪一站？例：/公車 226 中山國小');
  });
});
