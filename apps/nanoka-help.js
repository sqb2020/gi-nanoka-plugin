/* global plugin */
import { replyHelp } from "../components/Help.js"

export class NanokaHelp extends plugin {
  constructor() {
    super({
      name: "gi-nanoka-help",
      dsc: "gi.nanoka.cc 图鉴插件帮助",
      event: "message",
      priority: 500,
      rule: [
        { reg: "^#图鉴帮助$", fnc: "help" }
      ]
    })
  }

  async help() {
    await replyHelp(this.e)
    return true
  }
}
