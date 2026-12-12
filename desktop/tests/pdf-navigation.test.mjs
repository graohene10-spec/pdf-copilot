import test from 'node:test'
import assert from 'node:assert/strict'
import { tidy } from '../src/reader/pdf-navigation.ts'

test('PDF 目录标题合拢排开的汉字、书名号和全角标点', () => {
  assert.equal(tidy(' 《 经 典　力 学 》 （ 上 ） '), '《经典力学》（上）')
})

test('PDF 目录标题去掉首尾空白，英文和数字旁的空白折成一个空格', () => {
  assert.equal(tidy('\t第  2 章\n经 典 力 学   Classical\t Mechanics '), '第 2 章经典力学 Classical Mechanics')
  assert.equal(tidy(' \n\t '), '')
})
