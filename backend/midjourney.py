"""APIMart Midjourney. Structured parameters keep the quoted speed and count authoritative."""
import re
import unicodedata

if __package__:
    from . import apimart_image_provider as provider
else:
    import apimart_image_provider as provider

ImageTaskError = provider.ImageTaskError
UPSCALES = ("upscale", "upscale_creative")
FOLLOW_UPS = ("variation", "reroll", *UPSCALES)
PATH = "/midjourney/generations"
RATIOS = {**provider.RATIOS, **provider.NANO3_RATIOS}
NUMERIC_LIMITS = {"stylize": 1000, "chaos": 100, "weird": 3000, "seed": 4294967295, "sw": 1000}


def _text(value, *, required=False):
    if not isinstance(value, str) or (required and not value.strip()) or len(value.strip()) > 6000:
        raise ImageTaskError("PROMPT_INVALID", "请填写正面提示词。正面和负面提示词各不超过 6000 字。")
    # Raw flags work in both positive and negative text and can change the
    # version, request repeats or produce a 24-image draft instead of four.
    normalized = unicodedata.normalize("NFKC", value)
    if re.search(r"(?:--|[—–])\s*[a-zA-Z]", normalized) or re.search(r'\{[^{}"]*,[^{}"]*\}', normalized):
        raise ImageTaskError("PROMPT_INVALID", "请移除提示词中的 Midjourney 参数或批量组合，改用生成参数面板。")
    return value.strip()


def _options(data, body):
    for name, limit in NUMERIC_LIMITS.items():
        value = data.get("mj_" + name)
        if value is None or value == "":
            continue
        if type(value) is not int or not 0 <= value <= limit:
            raise ImageTaskError("IMAGE_PARAMETER_INVALID", f"Midjourney 参数 {name} 须为 0–{limit} 的整数。")
        body[name] = value
    for name in ("raw", "hd", "tile"):
        value = data.get("mj_" + name, False)
        if not isinstance(value, bool):
            raise ImageTaskError("IMAGE_PARAMETER_INVALID", "请检查原始风格、高清和平铺设置。")
        if value:
            body[name] = True
    sref = data.get("mj_sref")
    if sref not in (None, ""):
        if not isinstance(sref, str) or not re.fullmatch(r"random|[0-9]{1,10}", sref.strip()):
            raise ImageTaskError("IMAGE_PARAMETER_INVALID", "风格参考请填写数字风格代码或 random。")
        body["sref"] = sref.strip()
    elif "sw" in body:
        raise ImageTaskError("IMAGE_PARAMETER_INVALID", "请先填写风格参考再设置风格权重。")
    iw = data.get("mj_iw")
    if iw not in (None, ""):
        limit = 2 if body["version"] == "niji 8" else 3
        if not body.get("image_urls") or type(iw) not in (int, float) or not 0 <= iw <= limit:
            raise ImageTaskError("IMAGE_PARAMETER_INVALID", f"请添加参考图，并将图片权重设为 0–{limit}。")
        body["iw"] = iw


def build_request(model, data, references=(), *, mask=None, parent_task_id=None):
    """Prepare the immutable fields for reservation; never accept a client-supplied upstream task ID."""
    spec = provider.MIDJOURNEY_MODELS[model]
    v9 = model == provider.MIDJOURNEY_V9
    action = data.get("mj_action", "imagine")
    speed = data.get("mj_speed", "fast" if v9 else "relax")
    thinking = data.get("mj_thinking", False)
    if not isinstance(thinking, bool) or (thinking and not v9):
        raise ImageTaskError("IMAGE_PARAMETER_INVALID", "仅 Midjourney V9 支持思考模式。")
    if v9 and (action not in ("imagine", "variation", "reroll") or data.get("niji") or data.get("mj_niji")):
        raise ImageTaskError("IMAGE_OPERATION_UNSUPPORTED", "Midjourney V9 仅支持普通生成、变体和整组重抽。")
    if action not in ("imagine", "edits", *FOLLOW_UPS) or not isinstance(speed, str) or speed not in spec["speed_credit_costs"]:
        raise ImageTaskError("IMAGE_PARAMETER_INVALID", "请选择支持的 Midjourney 操作和速度。")
    if mask or data.get("output_format", "png") != "png" or any(data.get(k) for k in (
            "task", "mask_b64", "mask_storage_path", "mask_url", "draft", "mj_draft", "repeat", "extra", "custom_id")):
        raise ImageTaskError("IMAGE_OPERATION_UNSUPPORTED", "当前 Midjourney 操作不支持此参数组合。")
    count = 1 if action in UPSCALES else 4
    requested = data.get("count", count)
    if type(requested) is not int or requested != count:
        raise ImageTaskError("IMAGE_COUNT_INVALID", f"本次操作按最多 {count} 张预留积分，请重新确认。")
    body = {"model": model, "n": count, "speed": speed, "mj_action": action}
    if action in FOLLOW_UPS:
        if references or not isinstance(parent_task_id, str) or not provider.TASK_ID.fullmatch(parent_task_id):
            raise ImageTaskError("IMAGE_PARENT_INVALID", "请从已完成的 Midjourney 作品中选择原图。")
        body["task_id"] = parent_task_id
        if action != "reroll":
            index = data.get("mj_index")
            if type(index) is not int or not 1 <= index <= 4:
                raise ImageTaskError("IMAGE_PARAMETER_INVALID", "请选择第 1–4 张图片。")
            body["index"] = index
        return body

    if len(references) > spec["references"] or (action == "edits" and not references):
        raise ImageTaskError("REFERENCE_MODEL_LIMIT", "Midjourney 最多支持 4 张参考图，指令编辑至少需要 1 张。")
    if references:
        # The route validates and normalizes Base64 before this check. Delivery
        # adds the data URI prefix only after calculating the request fingerprint.
        if any(not isinstance(ref, str) or not ref or
               len(ref) // 4 * 3 - ref.count("=", -2) > provider.MIDJOURNEY_REFERENCE_BYTES for ref in references):
            raise ImageTaskError("REFERENCE_IMAGE_INVALID", "请上传有效参考图，每张最多 12 MB。")
        body["image_urls"] = list(references)
    size = data.get("size", "")
    if not isinstance(size, str) or (size not in ("", "auto") and size not in RATIOS and size not in RATIOS.values()):
        raise ImageTaskError("IMAGE_SIZE_INVALID", "请选择 Midjourney 支持的画面比例。")
    body.update(version=spec["version"], prompt=_text(data.get("prompt"), required=True),
                size=RATIOS.get(size, size or "auto"))
    negative = _text(data.get("negative_prompt", ""))
    if negative:
        body["negative_prompt"] = negative
    _options(data, body)
    if v9 and body.get("hd") and body["size"] != "auto":
        width, height = map(int, body["size"].split(":"))
        if max(width, height) > 4 * min(width, height):
            raise ImageTaskError("IMAGE_SIZE_INVALID", "Midjourney V9 高清画幅须在 1:4 至 4:1 之间。")
    if thinking:
        body["thinking"] = True
    return body


def _task(key, task_id):
    if not isinstance(task_id, str) or not provider.TASK_ID.fullmatch(task_id):
        raise ImageTaskError("APIMART_TASK_INVALID", "图片任务编号无效。")
    payload = provider.api_request("GET", f"/midjourney/{task_id}", key)
    row = payload.get("data", payload)
    if not isinstance(row, dict) or any(row[k] != task_id for k in ("id", "task_id") if k in row):
        raise ImageTaskError("APIMART_TASK_INVALID", "图片任务状态暂时无法确认。", 503)
    return row


def upscale_id(key, parent_task_id, model, index, creative):
    # U1–U4 only select a tile. A true 2x operation requires the provider's
    # opaque grid job ID from the corresponding parent button.
    try:
        row = _task(key, parent_task_id)
    except ImageTaskError as exc:
        # No paid request has been made yet. Release the reservation even if
        # we cannot establish whether the old job is still available.
        raise ImageTaskError("IMAGE_PARENT_INVALID", "原图暂时无法查询，尚未提交放大任务。", exc.status) from None
    buttons = row.get("buttons")
    if row.get("status") == "SUCCESS" and isinstance(buttons, list):
        for button in buttons:
            value = button.get("customId") if isinstance(button, dict) else None
            match = isinstance(value, str) and re.fullmatch(
                rf"MJ::JOB::(?:upsample|variation)::{index}::([a-zA-Z0-9_-]{{1,160}})", value)
            if match:
                version = "v8r1" if model == "midjourney-niji-8" else "v8r2"
                kind = "creative" if creative else "subtle"
                return f"MJ::JOB::upsample_{version}_2x_{kind}::{index}::{match[1]}"
    raise ImageTaskError("IMAGE_PARENT_INVALID", "这张图片暂不支持 2× 放大，请选择近期生成的普通清晰度图片。")


def submission(key, body):
    """Strip billing fields. The endpoint selects model=midjourney automatically."""
    params = dict(body)
    action, model = params.pop("mj_action"), params.pop("model")
    params.pop("n")
    if action in FOLLOW_UPS:
        # Inherited settings are reserved locally. APIMart derives them from task_id.
        params.pop("hd", None)
        params.pop("thinking", None)
    if params.get("size") == "auto":
        del params["size"]
    if action in UPSCALES:
        params["custom_id"] = upscale_id(key, params["task_id"], model, params.pop("index"),
                                         action == "upscale_creative")
        action = "upscale"
    return PATH if action == "imagine" else f"{PATH}/{action}", params


def query(key, task_id):
    row = _task(key, task_id)
    status = {"NOT_START": "pending", "SUBMITTED": "pending", "IN_PROGRESS": "processing",
              "SUCCESS": "completed", "FAILURE": "failed", "CANCELLED": "cancelled"}.get(
                  str(row.get("status")).upper(), "unknown")
    urls, error = [], None
    if status == "completed":
        # The contact sheet is not a fifth image. Preserve index order so
        # subsequent V1–V4 and upscale buttons target the right composition.
        urls = row.get("image_urls")
        if (not isinstance(urls, list) or not 1 <= len(urls) <= 4 or
                any(not isinstance(url, str) or not url for url in urls) or
                len(set(urls)) != len(urls)):
            raise ImageTaskError("APIMART_RESULT_UNCERTAIN", "上游已完成，单图结果暂未确认，请查询原任务。", 503)
    elif status in ("failed", "cancelled"):
        error = provider.image_failure_code(row.get("fail_reason") or row.get("error") or row)
    return {"status": status, "urls": urls, "error_code": error}
