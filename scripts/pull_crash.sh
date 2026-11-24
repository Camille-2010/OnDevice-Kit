#!/bin/bash
# 设备序列号带空格（"…jSZqS9 (2)._adb-tls-connect._tcp"），
# adb 的 -s 不接受带空格参数 → 用 ANDROID_SERIAL 环境变量传递
export ANDROID_SERIAL='adb-WOQ4XC8PGILBWSPN-jSZqS9 (2)._adb-tls-connect._tcp'
timeout 40 adb shell 'logcat -d -b crash -t 600 > /sdcard/crash.txt' || echo 'logcat failed'
timeout 40 adb shell 'grep -a -E "FATAL|JavascriptException|TypedArray|Non-js|SIGSEGV|OutOfMemory|Build fingerprint" /sdcard/crash.txt | tail -15'
