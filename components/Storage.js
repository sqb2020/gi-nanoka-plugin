/**
 * 本地存储的基础工具：路径、深合并、原子写入
 */
import fs from "fs"
import path from "path"
import { fileURLToPath } from "url"

export const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..")
export const DATA_DIR = path.join(ROOT, "data")

export const isPlainObject = value =>
  value !== null && typeof value === "object" && !Array.isArray(value)

/**
 * 深合并：对象逐键合并，数组与其余类型直接覆盖
 * patch 中为 undefined 的键视为「未修改」
 */
export function deepMerge(base, patch) {
  if (patch === undefined) return base
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch
  const out = { ...base }
  for (const [key, value] of Object.entries(patch)) {
    out[key] = key in out ? deepMerge(out[key], value) : value
  }
  return out
}

/** 先写临时文件再改名，避免写一半时崩溃留下损坏的文件 */
export function atomicWrite(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const temp = `${file}.${process.pid}.tmp`
  fs.writeFileSync(temp, content, "utf-8")
  fs.renameSync(temp, file)
}
