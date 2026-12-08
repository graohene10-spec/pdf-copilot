// 「机器造机器」的循环顺序：九台机器，每台带它的装饰。顺序照引擎 build.mjs 的 ORDER（剪影高 / 宽 / 低交替，动作各不相同）。
// 原型的 chain.js 每次载入都用 ?v=Date.now() 动态导入装饰；这里一律静态导入，整个引擎打成一个按需加载的分块。
// 改了机器或装饰：照 scripts/constructivist/machines/ 里的说明在引擎里改好，再把 machines/<id>/ 的两个文件拷回来。
import crane from './machines/crane/machine.js'
import craneDeco from './machines/crane/deco.js'
import gears from './machines/gears/machine.js'
import gearsDeco from './machines/gears/deco.js'
import pumpjack from './machines/pumpjack/machine.js'
import pumpjackDeco from './machines/pumpjack/deco.js'
import press from './machines/press/machine.js'
import pressDeco from './machines/press/deco.js'
import excavator from './machines/excavator/machine.js'
import excavatorDeco from './machines/excavator/deco.js'
import steam from './machines/steam/machine.js'
import steamDeco from './machines/steam/deco.js'
import loom from './machines/loom/machine.js'
import loomDeco from './machines/loom/deco.js'
import lathe from './machines/lathe/machine.js'
import latheDeco from './machines/lathe/deco.js'
import stamp from './machines/stamp/machine.js'
import stampDeco from './machines/stamp/deco.js'

export const ORDER = ['crane', 'gears', 'pumpjack', 'press', 'excavator', 'steam', 'loom', 'lathe', 'stamp']
const pairs = [[crane, craneDeco], [gears, gearsDeco], [pumpjack, pumpjackDeco], [press, pressDeco], [excavator, excavatorDeco], [steam, steamDeco], [loom, loomDeco], [lathe, latheDeco], [stamp, stampDeco]]
export const CHAIN = pairs.map(([machine, deco]) => ({ ...machine, deco }))
