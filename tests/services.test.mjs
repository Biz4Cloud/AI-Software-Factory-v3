import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { PreparedServices } from '../dist/project/services.js';

test('consumer resolves host environment credential references and reports missing values without exposing secrets', async () => {
  const name = 'FACTORY_TEST_PREPARED_CREDENTIAL';
  const before = process.env[name];
  process.env[name] = 'fixture-credential-value';
  try {
    const resolver = new PreparedServices();
    const services = [{
      id: 'consumer', name: 'Consumer', environment: 'development', endpoint: 'http://localhost',
      credentials: [
        { mechanism: 'environment', reference: name, configKey: 'SERVICE_TOKEN' },
        { mechanism: 'environment', reference: name, configKey: 'PATH' },
        { mechanism: 'environment', reference: name, configKey: 'bad.key' },
        { mechanism: 'environment', reference: 'FACTORY_TEST_UNAVAILABLE_REFERENCE', configKey: 'OTHER_TOKEN' },
      ],
    }, {
      id: 'production', name: 'Production', environment: 'production', endpoint: 'https://example.invalid',
      credentials: [{ mechanism: 'environment', reference: name, configKey: 'PROD_TOKEN' }],
    }];
    const result = await resolver.resolveEnvironment(services, 'development');
    assert.equal(result.values.SERVICE_TOKEN, 'fixture-credential-value');
    assert.equal(result.values.PROD_TOKEN, undefined);
    assert.equal(result.values.OTHER_TOKEN, undefined);
    assert.deepEqual(result.redact, ['fixture-credential-value']);
    assert.deepEqual(result.diagnostics.map(x=>x.available), [true,false,false,false]);
    assert.equal(result.values.PATH,undefined);
    assert.equal(result.values['bad.key'],undefined);
    assert.ok(!JSON.stringify(await resolver.diagnostics(services,'development')).includes('fixture-credential-value'));
    await assert.rejects(resolver.resolveEnvironment(services, 'production'), /explicit release authorization/);
    assert.equal((await resolver.connectivity(services[1])).status,'BLOCKED');
  } finally {
    if (before === undefined) delete process.env[name]; else process.env[name] = before;
  }
});

test('connectivity checks actual consumer TCP connection, not service internals', async () => {
  const listener=createServer(socket=>socket.destroy());
  await new Promise(resolve=>listener.listen(0,'127.0.0.1',resolve));
  const port=listener.address().port;
  const service={id:'network',name:'Local test listener',environment:'development',endpoint:'tcp://127.0.0.1:'+port,credentials:[]};
  const resolver=new PreparedServices();
  try {
    const result=await resolver.connectivity(service,1000);
    assert.equal(result.status,'PASS');
    assert.equal(result.serviceId,service.id);
  } finally {
    await new Promise(resolve=>listener.close(resolve));
  }
  const unavailable=await resolver.connectivity(service,1000);
  assert.equal(unavailable.status,'BLOCKED');
  assert.match(unavailable.reason,/connection failed/);
});
