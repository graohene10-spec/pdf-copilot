// 用 node --import 挂上：按环境变量 REL173_PATCHES 在加载时替换指定脚本里的一小段原文（只用来改端口、
// 给 Vite 补上 configLoader: 'native'），脚本文件本身不动。替换不到就报错退出，不会悄悄用回原来的端口。
// REL173_PATCHES = [{ "file": "/scripts/xxx.mjs", "from": "原文", "to": "换成", "skipIf": "已经有这段就跳过（可不填）" }, …]（file 按 URL 结尾匹配）
import { register } from 'node:module'

register('./patch-load.mjs', import.meta.url, { data: { patches: JSON.parse(process.env.REL173_PATCHES || '[]') } })
