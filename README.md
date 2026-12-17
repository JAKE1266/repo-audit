> **宸插苟鍏?[devkit](https://github.com/JAKE1266/devkit)锛岃浣跨敤 `devkit audit`** 鈥?鏈粨搴撲繚鐣欎负鍘嗗彶鍙傝€冦€俙n
# repo-audit

> 零依赖的发布前仓库体检 —— 在 `git push` 之前，把「README/LICENSE 缺失、密钥被跟踪、构建产物入库、package.json 路径写错、JSON 损坏、明文密钥」一次性查完。

## 为什么需要它

维护 68 个仓库时，发布前检查全靠人工：翻一遍文件、搜一遍 `sk-`、看一遍 `package.json` 的 `main` 指向。这些动作机械、易漏，且每次都重复。

`repo-audit` 把它们变成一条命令。它只读**已跟踪文件**（`git ls-files`），所以检查的就是 `git push` 实际会发出的内容，而不是工作区里碰巧存在的东西。零第三方依赖，不需要 `npm install`。

## 快速开始

```bash
git clone https://github.com/JAKE1266/repo-audit.git
cd repo-audit
node cli.js /path/to/your/repo

# 或全局安装
npm install -g .
repo-audit .
```

## 用法

```
repo-audit [目录] [选项]

选项:
      --json              JSON 输出
      --quiet             只输出 error/warning
      --max-size <MB>     大文件阈值(默认 5)
      --no-content        不扫文件内容(更快)
      --strict            warning 也导致退出 1
      --version / -h

退出码: 0 通过 / 1 有问题 / 2 用法错误
```

## 检查项

| 规则 | 级别 | 说明 |
|---|---|---|
| `missing-readme` / `missing-license` | error | README / LICENSE 缺失 |
| `missing-gitignore` | warning | 没有 `.gitignore` |
| `secret-file` | error | 跟踪了 `.env`、`.pem`、`credentials.json`、`.npmrc` 等 |
| `generated-file` | error | 跟踪了 `node_modules/`、`dist/`、`__pycache__/` 等 |
| `temp-file` | warning | 跟踪了 `*.log` / `*.bak` / `*.tmp` |
| `large-file` | warning | 超过阈值的文件（默认 5 MiB） |
| `secret-in-content` | error | 源码里出现 `sk-` / `ghp_` / `AKIA` / `xoxb-` / 私钥块 |
| `bad-package-path` | error | `main` / `bin` / `exports` 指向不存在的文件 |
| `invalid-json` | error | `.json` 文件无法解析 |
| `missing-license-field` | warning | `package.json` 缺 `license` |

**测试夹具里的假密钥不算问题。** 默认忽略 `test/` `tests/` `spec/` 下的内容；否则审计结果全是误报，反而训练人忽视真问题。

**同一行被多条规则命中时只报一次。** 例如 `token = "ghp_..."` 同时匹配 GitHub token 和通用赋值规则，取更具体的那条。

## 输出示例

```bash
$ repo-audit .
✗ [secret-file] .env
   疑似敏感文件被跟踪: .env
! [missing-gitignore] (仓库)
   缺少 .gitignore

my-project: 24 个跟踪文件, 分支 main, 12 次提交, remote https://github.com/...
1 个错误, 1 个警告, 0 条提示
```

## 作为库使用

规则是纯函数，输入是虚拟文件列表，所以同样适用于本地仓库、GitHub API 返回的 tree，或测试夹具：

```js
import { audit, summarize } from 'repo-audit';
import { readRepo } from 'repo-audit/git';

const files = readRepo(process.cwd());
const findings = audit(files, { maxBytes: 5 * 1024 * 1024 });
console.log(summarize(findings));
```

## 设计取舍

**只看已跟踪文件。** 未跟踪文件不会 push，检查它们没有意义；这也让工具可以在 CI 的 clean checkout 上直接跑。

**不调用 `git` 做规则判断。** git 适配器只负责把仓库变成文件列表，规则层是纯函数——可测试、可移植到 API 数据源。

**大文件只是 warning。** 项目里确实可能需要放素材；提示而不是阻断，由人决定用不用 Git LFS。

## 文件结构

```
repo-audit/
├── cli.js               命令行入口
├── lib/
│   ├── rules.js         全部体检规则(纯函数)
│   └── git.js           git 适配器(ls-files + 文件内容)
└── test/
    ├── rules.test.mjs    25 项
    ├── git.test.mjs       7 项(真实 git 仓库)
    └── cli.test.mjs       9 项(真实进程 E2E)
```

## 测试

```bash
npm test
```

41 项测试，含真实 git 仓库夹具与真实进程 E2E。

## License

MIT
