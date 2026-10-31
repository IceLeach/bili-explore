#!/usr/bin/env node
// 入口：加载编译产物（Node 不能在 node_modules 里剥 TS 类型，所以发布包带 dist/）
import '../dist/cli.js'
