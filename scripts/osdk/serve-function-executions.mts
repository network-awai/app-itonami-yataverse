import { parseArgs } from 'node:util';
import { startFunctionExecutionCoordinator } from '../../src/osdk/function-execution-coordinator.mts';

const { values } = parseArgs({ options: { 'data-dir': { type: 'string' }, port: { type: 'string' } } });
const port = values.port === undefined ? 0 : Number(values.port);
if (!values['data-dir'] || !Number.isInteger(port) || port < 0 || port > 65535) {
  throw new Error('Specify --data-dir and optionally --port');
}
const service = await startFunctionExecutionCoordinator({
  directory: values['data-dir'], port, key: process.env.FOUNDRY_EXECUTION_COORDINATOR_KEY ?? '',
});
console.log(JSON.stringify({ event: 'listening', url: service.url }));
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void service.close(); });
}
