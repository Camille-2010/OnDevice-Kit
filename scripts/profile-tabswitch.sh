#!/bin/bash
# 切 Tab / 滚动 帧率取证脚本（2026-11-15 创建；同日复核后改为自动适配真机）
# 用途：量化「底部栏四选项切页」与「滚动」的真实掉帧，修复前后各跑一次对比。
# 前提：设备 adb 已连接（无线/USB 均可），App 已安装。
#
# 用法：bash profile-tabswitch.sh
#   ADB         adb 可执行文件，默认用 PATH 里的 adb；本机可设成完整路径，例如
#               ADB="F:/OnDevice Kit/tools/android-sdk/sdk/platform-tools/adb.exe"
#   ADB_SERIAL  设备序列号，默认自动取第一个在线 device（无线序列号含空格也能用）
#   OUT_DIR     日志目录，默认 /f/attack-2026-11-13
# 输出：$OUT_DIR/profile-<时间戳>.log
#
# 原始版本的坐标写死 1440x3200，换机型（如小米 12）会全部点空；
# 现在按 wm size 读到的真实分辨率等比换算。adb 也统一带 -s，避免多设备时点错机。

ADB="${ADB:-adb}"
OUT_DIR="${OUT_DIR:-/f/attack-2026-11-13}"
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/profile-$(date +%m%d-%H%M%S).log"
PKG="com.pocketpalai"

echo "== 设备 ==" | tee -a "$OUT"
"$ADB" devices | tr -d '\r' | tee -a "$OUT"

SERIAL="${ADB_SERIAL:-$("$ADB" devices | tr -d '\r' | awk -F'\t' '/\tdevice$/{print $1;exit}')}"
if [ -z "$SERIAL" ]; then
  echo "没有找到已连接的设备：先 adb connect，或插线后重试" | tee -a "$OUT"
  exit 1
fi
# 用数组保证带空格的序列号 / adb 路径都能原样传参
ADBC=("$ADB" -s "$SERIAL")
echo "使用设备: [$SERIAL]" | tee -a "$OUT"

# 按真机分辨率等比换算坐标（基准值来自 1440x3200 机型）
SIZE="$("${ADBC[@]}" shell wm size | tr -d '\r' | tail -1)"
SW=$(echo "$SIZE" | sed -n 's/.*: *\([0-9][0-9]*\)x.*/\1/p')
SH=$(echo "$SIZE" | sed -n 's/.*x\([0-9][0-9]*\).*/\1/p')
if [ -z "$SW" ] || [ -z "$SH" ]; then
  SW=1440
  SH=3200
  echo "读不到分辨率（$SIZE），回退基准 ${SW}x${SH}" | tee -a "$OUT"
else
  echo "真机分辨率: ${SW}x${SH}" | tee -a "$OUT"
fi
sx() { echo $(($1 * SW / 1440)); }
sy() { echo $(($1 * SH / 3200)); }

HOME_X=$(sx 190)
MODELS_X=$(sx 545)
MORE_X=$(sx 900)
ME_X=$(sx 1255)
TAB_Y=$(sy 3080)
# 滑动：X 取屏幕中间，Y 按基准屏高换算
SWIPE_X=$((SW / 2))
SWIPE_DOWN_FROM=$(sy 2500)
SWIPE_DOWN_TO=$(sy 900)
SWIPE_UP_FROM=$(sy 1000)
SWIPE_UP_TO=$(sy 2400)
echo "底栏坐标: 首页=$HOME_X 模型=$MODELS_X 更多=$MORE_X 我的=$ME_X Y=$TAB_Y" | tee -a "$OUT"

echo "== 冷启动 App ==" | tee -a "$OUT"
"${ADBC[@]}" shell monkey -p "$PKG" -c android.intent.category.LAUNCHER 1 >/dev/null 2>&1
sleep 6

echo "== 阶段1: 首页静置 3s（应零掉帧）==" | tee -a "$OUT"
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" reset >/dev/null
sleep 3
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" | grep -E "Total frames|Janky frames|50th|90th|95th|99th" | tee -a "$OUT"

echo "== 阶段2: 首页↔模型 来回切 6 次 ==" | tee -a "$OUT"
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" reset >/dev/null
for i in 1 2 3; do
  "${ADBC[@]}" shell input tap "$MODELS_X" "$TAB_Y"; sleep 1.2
  "${ADBC[@]}" shell input tap "$HOME_X" "$TAB_Y";   sleep 1.2
done
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" | grep -E "Total frames|Janky frames|50th|90th|95th|99th" | tee -a "$OUT"

echo "== 阶段3: 模型页滚动 8 次 ==" | tee -a "$OUT"
"${ADBC[@]}" shell input tap "$MODELS_X" "$TAB_Y"; sleep 1.2
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" reset >/dev/null
for i in 1 2 3 4; do
  "${ADBC[@]}" shell input swipe "$SWIPE_X" "$SWIPE_DOWN_FROM" "$SWIPE_X" "$SWIPE_DOWN_TO" 220; sleep 0.7
  "${ADBC[@]}" shell input swipe "$SWIPE_X" "$SWIPE_UP_FROM" "$SWIPE_X" "$SWIPE_UP_TO" 220;   sleep 0.7
done
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" | grep -E "Total frames|Janky frames|50th|90th|95th|99th" | tee -a "$OUT"

echo "== 阶段4: 首页↔更多 来回切 4 次（对照）==" | tee -a "$OUT"
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" reset >/dev/null
for i in 1 2; do
  "${ADBC[@]}" shell input tap "$MORE_X" "$TAB_Y"; sleep 1.2
  "${ADBC[@]}" shell input tap "$HOME_X" "$TAB_Y"; sleep 1.2
done
"${ADBC[@]}" shell dumpsys gfxinfo "$PKG" | grep -E "Total frames|Janky frames|50th|90th|95th|99th" | tee -a "$OUT"

echo "== 完成: $OUT ==" | tee -a "$OUT"
