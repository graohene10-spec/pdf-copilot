// 连不上 AI 服务（断网、服务地址不对、被拦下）时给读者看的话。服务端回了具体的错（状态码、对方给的说明）不在此列，照旧显示原文。
export const AI_UNREACHABLE = '无法连接 AI 服务，请检查网络或服务地址'

/** 是不是连不上：浏览器的 fetch 连不上时报 TypeError（Chrome「Failed to fetch」、Firefox「NetworkError …」、Safari「Load failed」），
 *  桌面端的原生传输层报这两句（见 src-tauri/src/http_stream.rs）。只认这几种，别的 TypeError（程序出错）照旧显示原文。 */
export function aiUnreachable(error: any) {
  const message = String(error?.message ?? error ?? '')
  return (error instanceof TypeError && /fetch|network|load failed/i.test(message)) || /^(网络请求未能完成|读取接口响应失败)/.test(message)
}

/** 回答出错时显示的话：连不上的换成上面那句，其余照旧。 */
export function aiErrorText(error: any) { return aiUnreachable(error) ? AI_UNREACHABLE : error?.message || String(error) }
