/**
 * trajectory namespace strings (session log view; zh is canonical).
 *
 * Record kinds, column headers and metric labels stay in English on purpose:
 * they name machine data the log itself records, and mixing a translated tag
 * with an untranslated payload reads worse than keeping both verbatim.
 */
export const trajectoryZh = {
  // View tabs above the session body.
  "trajectory.tab.chat": "对话",
  "trajectory.tab.trajectory": "轨迹",
  // Header action: save the raw session log file.
  "trajectory.export": "会话日志",
  "trajectory.export.dialogTitle": "导出会话日志",
  "trajectory.export.failed": "导出会话日志失败",
  "trajectory.export.unavailable": "该会话还没有日志文件",

  // Toolbar.
  "trajectory.toolbar.aria": "轨迹工具栏",
  "trajectory.toolbar.duration": "Duration",
  "trajectory.toolbar.useActualDuration": "按真实耗时排布",
  "trajectory.toolbar.useEqualWidth": "按等宽步骤排布",
  "trajectory.toolbar.turns": "Turns",
  "trajectory.toolbar.expandTurns": "展开全部轮次",
  "trajectory.toolbar.collapseTurns": "折叠全部轮次",
  "trajectory.toolbar.calls": "Calls",
  "trajectory.toolbar.expandCalls": "展开全部工具调用",
  "trajectory.toolbar.collapseCalls": "折叠全部工具调用",
  "trajectory.toolbar.search": "搜索轨迹",
  "trajectory.toolbar.searchPlaceholder": "搜索",
  "trajectory.toolbar.running": "运行中",

  // Overview.
  "trajectory.overview.lane.input": "Input",
  "trajectory.overview.lane.model": "Model",
  "trajectory.overview.lane.tools": "Tools",
  "trajectory.overview.clearFocus": "清除区间筛选",
  "trajectory.overview.focused": "已按区间筛选 {count} 条记录",
  "trajectory.overview.compressedHint": "耗时轴已省略操作之间的空闲时间",

  // Ledger.
  "trajectory.ledger.turn": "Turn {turn}",
  "trajectory.ledger.folded": "{steps} 步 · {calls} 次工具调用",
  "trajectory.ledger.systemPrompt": "初始系统提示词",
  "trajectory.ledger.outOfContext": "已被压缩移出上下文",
  "trajectory.ledger.empty": "该会话还没有记录",
  "trajectory.ledger.noMatch": "没有匹配的记录",
  "trajectory.ledger.loadFailed": "读取会话日志失败",
  "trajectory.ledger.noTiming": "该会话的日志没有记录完成时间，因此不显示耗时",

  // Inspector.
  "trajectory.inspector.close": "关闭",
  "trajectory.inspector.tab.summary": "Summary",
  "trajectory.inspector.tab.preview": "Preview",
  "trajectory.inspector.tab.raw": "Raw",
  "trajectory.inspector.turnStep": "Turn {turn} · Step {step}",
  "trajectory.inspector.source": "来源",
  "trajectory.inspector.request": "Request #{request}",
  "trajectory.inspector.status": "状态",
  "trajectory.inspector.status.completed": "已完成",
  "trajectory.inspector.status.error": "出错",
  "trajectory.inspector.status.pending": "未记录结果",
  "trajectory.inspector.tokens": "Token",
  "trajectory.inspector.tokens.input": "输入",
  "trajectory.inspector.tokens.output": "输出",
  "trajectory.inspector.tokens.cacheRead": "缓存读取",
  "trajectory.inspector.tokens.cacheWrite": "缓存写入",
  "trajectory.inspector.cost": "费用",
  "trajectory.inspector.timing": "请求耗时",
  "trajectory.inspector.startedAt": "开始",
  "trajectory.inspector.duration": "总耗时",
  "trajectory.inspector.throughput": "平均吞吐",
  "trajectory.inspector.throughputHint":
    "输出 token 除以总耗时；日志未记录首字时延，无法单独给出生成速度",
  "trajectory.inspector.model": "模型",
  "trajectory.inspector.provider": "供应商",
  "trajectory.inspector.responseModel": "响应模型",
  "trajectory.inspector.responseId": "响应 ID",
  "trajectory.inspector.stopReason": "结束原因",
  "trajectory.inspector.thinking": "思考",
  "trajectory.inspector.toolCalls": "工具调用",
  "trajectory.inspector.arguments": "参数",
  "trajectory.inspector.result": "结果",
  "trajectory.inspector.callId": "调用 ID",
  "trajectory.inspector.tool": "工具",
  "trajectory.inspector.prompt": "系统提示词",
  "trajectory.inspector.enabledTools": "已启用工具",
  "trajectory.inspector.summary": "摘要",
  "trajectory.inspector.tokensBefore": "压缩前 token",
  "trajectory.inspector.thinkingLevel": "思考强度",
  "trajectory.inspector.images": "图片",
  "trajectory.inspector.empty": "无内容",
  "trajectory.inspector.copy": "复制",
  "trajectory.inspector.copied": "已复制",
};
