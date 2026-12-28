# 本地分词数据

这两份数据仅用于计算文本长度，不含模型权重。下载原文件后使用 Python 的 `gzip.compress(data, compresslevel=9, mtime=0)` 压缩。更新时先核对原始文件的 SHA-256 和许可，再同步复测浏览器与后端。

| 本地文件 | 原始文件 | 解压后的 SHA-256 |
| --- | --- | --- |
| o200k_base.bin | [OpenAI o200k_base](https://openaipublic.blob.core.windows.net/encodings/o200k_base.tiktoken) | 446a9538cb6c348e3516120d7c08b09f57c36495e2acfffe59a5bf8b0cfb1a2d |
| deepseek-v4.1.bin | [DeepSeek V4.1 Flash tokenizer.json](https://huggingface.co/deepseek-ai/DeepSeek-V4.1-Flash/resolve/main/tokenizer.json) | c90dfa01249db1be4245780a052ede752e1361c612ac6d08e2bdada7d599476b |

浏览器通过 gpt-tokenizer 加载 o200k_base，DeepSeek 在构建时将服务端同一份 gzip 词表封装为按需加载的 JavaScript 模块。浏览器在本地还原原始字节，避免下载管理器接管独立的二进制请求。许可见 [第三方依赖与素材说明](../../THIRD_PARTY_NOTICES.md)。
