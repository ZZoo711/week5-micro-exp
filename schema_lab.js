// Schema 契约断裂实验。用法：node schema_lab.js（需要 Node 16+、Git 2.32+）
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const { spawnSync } = require('child_process');

const gv = spawnSync('git', ['--version'], { encoding: 'utf8' });
const vm = !gv.error && /(\d+)\.(\d+)/.exec(gv.stdout);
if (!vm || Number(vm[1]) * 1000 + Number(vm[2]) < 2032) {
  console.error('需要 Git 2.32 或更高版本（安装后请重新打开终端）');
  process.exit(1);
}

const lab = fs.mkdtempSync(path.join(os.tmpdir(), 'schema-'));
const repo = path.join(lab, 'repo');
fs.mkdirSync(repo);
const emptyConfig = path.join(lab, 'gitconfig');
fs.writeFileSync(emptyConfig, '');
const env = { ...process.env, GIT_CONFIG_GLOBAL: emptyConfig, GIT_CONFIG_NOSYSTEM: '1' };
for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete env[k];

const log = [];
const say = (s = '') => { console.log(s); log.push(s); };
const title = (s) => say('\n===== ' + s + ' =====');
const write = (n, s) => fs.writeFileSync(path.join(repo, n), s, 'utf8');
const run = (cmd, args, input) =>
  spawnSync(cmd, args, { cwd: repo, env, input, encoding: 'utf8' });
function git(...args) {
  const r = run('git', args);
  if (r.error) throw r.error;
  assert.strictEqual(r.status, 0, r.stderr);
  say('$ git ' + args.join(' '));
  if (r.stdout.trim()) say(r.stdout.trimEnd());
}
const node = (file, input) => run(process.execPath, [file], input);

const COLLECTOR = `'use strict';
// 数据采集模块：输出嵌套结构
const record = {
  schemaVersion: '1.0',
  device: { id: 'sensor-01', location: { room: 'A101' } },
  reading: { temperature: 23.5, unit: 'C' },
};
process.stdout.write(JSON.stringify(record));
`;

const BROKEN = `'use strict';
// 数据处理模块（故障版）：误以为输入是平面键名
const data = JSON.parse(require('fs').readFileSync(0, 'utf8'));
const id = data['device.id'].toUpperCase();
console.log(id + ' ' + data['reading.temperature'].toFixed(1));
`;

const str = { type: 'string', minLength: 1 };
const obj = (properties) =>
  ({ type: 'object', required: Object.keys(properties), additionalProperties: false, properties });
const SCHEMA = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'SensorRecord',
  ...obj({
    schemaVersion: { const: '1.0' },
    device: obj({ id: str, location: obj({ room: str }) }),
    reading: obj({ temperature: { type: 'number', minimum: -50, maximum: 100 }, unit: { enum: ['C'] } }),
  }),
};

const VALIDATOR = `'use strict';
// 只实现本契约用到的关键字；遇到其他关键字直接报错，避免“以为校验了”
const KNOWN = ['$schema', 'title', 'type', 'required', 'additionalProperties',
  'properties', 'const', 'enum', 'minLength', 'minimum', 'maximum'];
const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function validate(schema, v, at = '$') {
  for (const k of Object.keys(schema)) {
    if (!KNOWN.includes(k)) throw new Error('校验器不支持关键字 ' + k);
  }
  if (schema.type && typeOf(v) !== schema.type) return [at + ' 类型应为 ' + schema.type];
  const errors = [];
  if ('const' in schema && v !== schema.const) errors.push(at + ' 应等于 ' + schema.const);
  if (schema.enum && !schema.enum.includes(v)) errors.push(at + ' 不在允许值中');
  if ('minLength' in schema && v.length < schema.minLength) errors.push(at + ' 不能为空');
  if ('minimum' in schema && v < schema.minimum) errors.push(at + ' 过小');
  if ('maximum' in schema && v > schema.maximum) errors.push(at + ' 过大');
  if (schema.properties) {
    for (const k of schema.required || []) {
      if (!has(v, k)) errors.push(at + '.' + k + ' 缺失');
    }
    for (const k of Object.keys(v)) {
      if (has(schema.properties, k)) errors.push(...validate(schema.properties[k], v[k], at + '.' + k));
      else if (schema.additionalProperties === false) errors.push(at + '.' + k + ' 是多余字段');
    }
  }
  return errors;
}
module.exports = validate;
`;

const FIXED = `'use strict';
// 数据处理模块（修复版）：先验收契约，再按嵌套路径取值
const validate = require('./validate');
const schema = require('./schema.json');

function reject(errors) {
  console.error('契约校验失败：' + errors.join('；'));
  process.exit(2);
}
let data;
try {
  data = JSON.parse(require('fs').readFileSync(0, 'utf8'));
} catch (e) {
  reject(['输入不是合法 JSON']);
}
const errors = validate(schema, data);
if (errors.length) reject(errors);
const { device, reading } = data;
console.log(device.id.toUpperCase() + ' ' + reading.temperature.toFixed(1) + reading.unit);
`;

try {
  title('1. 预置系统并提交');
  write('collector.js', COLLECTOR);
  write('processor.js', BROKEN);
  git('init', '-q');
  git('config', 'user.name', 'student');
  git('config', 'user.email', 'student@example.com');
  git('config', 'core.autocrlf', 'false');
  git('config', 'core.quotepath', 'false');
  git('add', 'collector.js', 'processor.js');
  git('commit', '-qm', 'chore: 预置微型系统');

  title('2. 复现崩溃');
  const sample = node('collector.js').stdout;
  say('采集模块输出：' + sample);
  const crash = node('processor.js', sample);
  say(crash.stderr.trimEnd());
  assert.notStrictEqual(crash.status, 0);
  assert.match(crash.stderr, /TypeError: Cannot read propert/);
  say("根因：data['device.id'] 查找的是名字带点的键；实际路径是 data.device.id");

  title('3. 制定契约并修复');
  write('schema.json', JSON.stringify(SCHEMA, null, 2) + '\n');
  write('validate.js', VALIDATOR);
  write('processor.js', FIXED);
  write('collector.js', COLLECTOR.replace('process.stdout.write',
    `const errors = require('./validate')(require('./schema.json'), record);
if (errors.length) throw new Error(errors.join('; '));
process.stdout.write`));
  say(JSON.stringify(SCHEMA, null, 2));
  git('diff', '--', 'processor.js', 'collector.js');

  title('4. 集成验证');
  const produced = node('collector.js');
  assert.strictEqual(produced.status, 0, produced.stderr);
  const ok = node('processor.js', produced.stdout);
  assert.strictEqual(ok.status, 0, ok.stderr);
  assert.strictEqual(ok.stdout.trim(), 'SENSOR-01 23.5C');
  say('正常输入 -> ' + ok.stdout.trim());

  title('5. 反例：违约数据必须被拒绝');
  const bad = (change) => { const d = JSON.parse(sample); change(d); return JSON.stringify(d); };
  const cases = [
    ['缺少 device', bad((d) => delete d.device)],
    ['温度是字符串', bad((d) => { d.reading.temperature = '23.5'; })],
    ['温度超范围', bad((d) => { d.reading.temperature = 999; })],
    ['空 id', bad((d) => { d.device.id = ''; })],
    ['未知单位', bad((d) => { d.reading.unit = 'F'; })],
    ['版本不符', bad((d) => { d.schemaVersion = '2.0'; })],
    ['多余字段', bad((d) => { d.device.name = 'x'; })],
    ['room 为 null', bad((d) => { d.device.location.room = null; })],
    ['旧平面格式', JSON.stringify({ 'device.id': 'a', 'reading.temperature': 1 })],
    ['根为数组', '[]'],
    ['非法 JSON', '{oops'],
  ];
  for (const [name, input] of cases) {
    const r = node('processor.js', input);
    assert.strictEqual(r.status, 2, name + '：' + r.stderr);
    assert(!r.stderr.includes('TypeError'));
    say('[拒绝] ' + name + ' -> ' + r.stderr.trim());
  }

  title('6. 提交修复');
  git('add', 'collector.js', 'processor.js', 'schema.json', 'validate.js');
  git('commit', '-qm', 'fix: 用 JSON Schema 契约修复模块集成');
  git('log', '--oneline');
  git('status', '--short');
  say('\n全部检查通过');
} catch (e) {
  say('\n实验失败：' + e.message);
  process.exitCode = 1;
} finally {
  say('实验目录：' + lab);
  fs.writeFileSync(path.join(__dirname, '契约实验日志.txt'), '\ufeff' + log.join('\n'), 'utf8');
}
