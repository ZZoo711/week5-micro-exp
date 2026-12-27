# 微实验：Schema 契约断裂与修复（第五周）

## 目录结构

- `schema_lab.js`：自包含的契约实验脚本。预置一个「采集模块输出嵌套 JSON、处理模块误按平面键名取值」的微型系统，复现 `TypeError` 崩溃，再用 JSON Schema 契约 + 校验器把模块集成修好，并用 11 个反例证明违约数据会被明确拒绝；无需网络与第三方依赖

脚本每次运行会在系统临时目录下新建 `schema-XXXXXX/`（内含 `repo/` 实验仓库与空 `gitconfig`），并在脚本同目录写出 `契约实验日志.txt`。

## 环境要求

- Node.js 16+（已用 Node 22.23.4 在 Windows 10 22H2 实测）
- Git 2.32+（脚本启动时会检查 `git --version`，低于 2.32 直接退出码 1 并提示）

## 实验步骤

```bash
node schema_lab.js
```

预期末尾输出：

```text
===== 6. 提交修复 =====
$ git commit -qm fix: 用 JSON Schema 契约修复模块集成
$ git log --oneline
5f5d927 fix: 用 JSON Schema 契约修复模块集成
8ff721f chore: 预置微型系统
$ git status --short

全部检查通过
实验目录：C:\Users\...\Temp\schema-XXXXXX
```

同时生成带 BOM 的 `契约实验日志.txt`；退出码 0 表示全部断言通过，失败时为 1 且日志记录 `实验失败：<原因>`。

## 实验内容与流程

| 步骤 | 操作 | 观察点 |
|---|---|---|
| 1 预置系统 | 写 `collector.js`（输出 `schemaVersion`、`device.id`、`device.location.room`、`reading.temperature`、`reading.unit` 嵌套对象）与 `processor.js`（故障版），提交 `chore: 预置微型系统` | 两类模块对「数据长什么样」没有共同约定 |
| 2 复现崩溃 | 采集输出通过 stdin 喂给处理模块 | 断言非 0 退出且 stderr 含 `TypeError: Cannot read propert...`；根因是 `data['device.id']` 找的是名字带点的键，真实路径是 `data.device.id` |
| 3 制定契约并修复 | 写 `schema.json`（JSON Schema draft 2020-12：`SensorRecord`，`schemaVersion` 必须为 `1.0`、`device`/`reading` 嵌套对象、`temperature` 数值 -50~100、`unit` 仅 `C`、`additionalProperties: false` 等）；写不依赖第三方库的 `validate.js`；重写 `processor.js` 先校验再按嵌套路径取值；`collector.js` 输出前也先自检 | 契约成为两个模块之间的唯一接口文档；校验器只实现契约用到的关键字，遇到不认识的关键字直接抛错，避免「以为校验了」 |
| 4 集成验证 | `collector.js` 输出喂给 `processor.js` | 退出码 0，输出 `SENSOR-01 23.5C` |
| 5 反例拒绝 | 11 个违约输入逐个喂给处理模块 | 全部以退出码 2 拒绝、stderr 无 `TypeError`，错误信息含具体路径 |
| 6 提交修复 | `git add` 四个文件并提交 `fix: 用 JSON Schema 契约修复模块集成` | `git status --short` 为空，日志两条提交 |

## 反例与拒绝信息

| 反例 | 校验器给出的错误 |
|---|---|
| 缺少 `device` | `$.device 缺失` |
| 温度为字符串 | `$.reading.temperature 类型应为 number` |
| 温度超范围（999） | `$.reading.temperature 过大` |
| 空 `id` | `$.device.id 不能为空` |
| 未知单位（F） | `$.reading.unit 不在允许值中` |
| 版本不符（2.0） | `$.schemaVersion 应等于 1.0` |
| 多余字段（`device.name`） | `$.device.name 是多余字段` |
| `room` 为 `null` | `$.device.location.room 类型应为 string` |
| 旧平面格式（`device.id` 键名） | 缺失 + 多余字段多条错误一并列出 |
| 根为数组 | `$ 类型应为 object` |
| 非法 JSON | `输入不是合法 JSON` |

## 隔离与可重复性

- 启动即检查 Git 版本（`(\d+)\.(\d+)` 折算成 主版本×1000+次版本，低于 2032 拒绝运行）
- 空 `GIT_CONFIG_GLOBAL`、`GIT_CONFIG_NOSYSTEM=1`，清空 `GIT_DIR` / `GIT_WORK_TREE` / `GIT_INDEX_FILE`，屏蔽本机 Git 配置
- 仓库内 `core.autocrlf=false`、`core.quotepath=false`，避免 Windows 换行符与中文路径转义干扰
- 采集模块与处理模块通过 stdin/stdout 管道集成，不依赖网络、端口或中间文件

## 已知注意点

1. 直接在脚本所在目录运行会把 `契约实验日志.txt` 写进该目录；
2. 系统临时目录下的 `schema-*` 不会自动清理，便于事后检查；
3. `validate.js` 是教学用最小校验器，只覆盖本契约用到的关键字，不是通用 JSON Schema 实现；
4. 只覆盖「数据结构契约」，不涉及字段语义（如温度是否合理由 `minimum`/`maximum` 这类约束表达）。
