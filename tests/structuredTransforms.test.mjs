import test from 'node:test';
import assert from 'node:assert/strict';
import { parse } from 'yaml';
import { layoutJson, layoutYaml, checkConversion } from '../src/utils/structuredTransforms.ts';

test('JSON formatting, minification and sorting keep raw numeric and string literals', () => {
  const input = '{"z":123456789012345678,"b":[-0,1.00e-4,{"z":"\\u4e2d","a":"ok"}],"a":1e400}';
  const expected = '{"a":1e400,"b":[-0,1.00e-4,{"a":"ok","z":"\\u4e2d"}],"z":123456789012345678}';
  assert.equal(layoutJson(layoutJson(input), 'compact'), input);
  assert.equal(layoutJson(layoutJson(input, 'sort'), 'compact'), expected);
  assert.throws(() => layoutJson('{"z":12,}'));
  assert.throws(() => checkConversion(input, 'json'));
  assert.doesNotThrow(() => checkConversion('{"z":"123456789012345678"}', 'json'));
});

test('YAML formatting and sorting keep comments and long IDs, unsafe conversions are rejected', () => {
  const input = '# 说明\nz: 123456789012345678 # 订单\na:\n  name: 测试 # 名称\n';
  for (const sort of [false, true]) {
    const result = layoutYaml(input, sort);
    for (const token of ['# 说明', '# 订单', '# 名称', '123456789012345678']) assert.ok(result.includes(token));
    assert.deepEqual(parse(result, { intAsBigInt: true }), parse(input, { intAsBigInt: true }));
    if (sort) assert.ok(result.indexOf('a:') < result.indexOf('z:'));
  }
  assert.throws(() => checkConversion(input, 'yaml'));
  assert.throws(() => layoutYaml('z: &x 1\na: *x', true));
});
