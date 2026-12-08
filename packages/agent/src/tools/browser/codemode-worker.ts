// browser 工具脚本虚拟机的工作线程入口：打包时作为 Sidecar 的单独入口（dist/sidecar/codemode-worker.mjs，见 apps/desktop/build/build.ts）；
// 源码运行时不用它，pi-codemode 按自身位置找到自带的入口。
import '@earendil-works/pi-codemode/worker'
