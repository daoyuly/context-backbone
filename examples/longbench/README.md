# LongBench v1 GLM 试跑

首轮 GLM 结果见 [2026-12-09 运行记录](RUN-2026-12-09.md)。

在 NarrativeQA、Qasper、MultiFieldQA-en 各抽取两个不同长度区间的公开样本，同题运行四组。完整输入使用原文。固定裁切从首尾交替取段。两组 SDK Planner 分别按最近位置和问题词相关性选段，并按原顺序投影。三个裁切组共用 10,000 UTF-8 字节的正文预算。GLM 输入和输出 token 以返回的 usage 为准。

## 复现

1. 从 [LongBench v1 官方数据集](https://huggingface.co/datasets/THUDM/LongBench)下载 `data.zip`，保存为 `artifacts/longbench/mirror.zip`。将其中的 `narrativeqa.jsonl`、`qasper.jsonl`、`multifieldqa_en.jsonl` 解压到同一目录。
2. 从上游仓库固定提交下载 `LongBench/config/dataset2prompt.json`、`LongBench/metrics.py` 和 `LongBench/eval.py`，同样保存至该目录。 [LongBench 上游固定提交](https://github.com/THUDM/LongBench/tree/2e00731f8d0bff23dc4325161044d0ed8af94c1e/LongBench)
3. 从仓库根目录运行以下命令。使用 `.env` 中的官方 GLM 端点、模型及密钥。

```sh
node --env-file=.env examples/longbench/run.mjs
```

runner 输出本次运行目录。进入该目录，使用安装了 `numpy`、`jieba`、`rouge`、`fuzzywuzzy` 的 Python 环境运行官方 scorer。

```sh
for arm in full head-tail sdk-recent sdk-lexical; do
  python ../eval.py --model "$arm"
done
```

`manifest.json` 保存样本、配置和数据哈希，`runs.jsonl` 保存逐题结果、发送状态、实际 usage 和耗时。每组官方分数写入 `pred/<arm>/result.json`。失败行的预测为空，并保留在评分分母。试跑使用宿主 GLM 请求和 SDK 文本选择，覆盖本仓库设计中的裁切对照。样本量和适配范围适合确定下一次实验方向，正式结果需扩大样本并使用校准后的 provider token 预算。 [设计方案](../../docs/context-engineering-sdk/22-public-benchmark-evaluation.md)

## 跨测评迁移试验

使用首轮 manifest 排除原来的六题。将 HotpotQA distractor validation 的 Parquet 数据用 DuckDB 的 `COPY (SELECT * FROM read_parquet(...)) TO ... (FORMAT JSON)` 转为 `hotpot-transfer.jsonl`，放入数据目录。将上游 `hotpot_evaluate_v1.py` 放入同一目录，评分环境额外安装 `ujson`。 [HotpotQA 数据](https://huggingface.co/datasets/hotpotqa/hotpot_qa) · [官方评分](https://github.com/hotpotqa/hotpot/blob/master/hotpot_evaluate_v1.py)

```sh
node --env-file=.env examples/longbench/run.mjs artifacts/longbench --transfer
python examples/longbench/score-transfer.py "$RUN_DIR"
```

将 `RUN_DIR` 设为 runner 打印的本次运行目录。迁移模式运行固定首尾、原词法排序和覆盖多条查询线索三组。LongBench 使用正文段落，HotpotQA 使用标题与整篇短文档。正文预算分别为 10,000 和 2,400 UTF-8 字节，实际用量以 GLM 报告为准。HotpotQA 使用官方答案 F1 函数，本地另算选中文档的支持覆盖。

## 多策略消融与复测

15 个配置的初筛和独立复测结果见 [语义与依赖裁切策略实测](SWEEP-2026-12-10.md)。

`sweep.mjs` 复用上述数据目录，并读取两次历史 manifest 来排除已经看过的题目。每次运行打印新的结果目录。用官方函数评分前，scorer 会核对全部预登记的任务、方案与重复次数。

```sh
node --env-file=.env examples/longbench/sweep.mjs artifacts/longbench screen
python examples/longbench/score-sweep.py "$SCREEN_DIR"
node --env-file=.env examples/longbench/sweep.mjs artifacts/longbench confirm head-tail lexical group outline bridge-pack two-hop
python examples/longbench/score-sweep.py "$CONFIRM_DIR"
```

分数包含失败请求。相同题目、相同请求正文和相同重复编号共享一次调用，避免模型随机性制造策略差异。请求文件用同一个 ID 关联共享结果。每组用量用于模拟各组单独运行，跨组实际总用量按请求文件去重。未返回 usage 的调用单独计数。

LongMemEval 使用官方 Oracle 历史做离线保留检查。将数据保存至指定位置，运行下面的命令。该检查对已提供的证据轮次评分，覆盖给定证据后的裁切。 [LongMemEval 数据及字段](https://github.com/xiaowu0162/LongMemEval)

```sh
node examples/longbench/memory-coverage.mjs artifacts/longbench/longmemeval-oracle.json
```
