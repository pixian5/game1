#!/usr/bin/env bash
# ===== 50 份候选备份的可逆合包（release:backup:pack） =====
# 只打包、不删除；默认在 /data/neon-heart/data 生成：
#   backup-archive-20261206.tar       （不压缩，内部是原始 .tgz）
#   backup-archive-20261206.sha256    （每个成员的 SHA-256）
# 参数：DATA_DIR ARCHIVE_NAME EXPECT_MEMBERS EXPECT_BYTES
# 说明：EXPECT_MEMBERS/BYTES 为 0 时不校验；固定 20261206 包默认 50 / 54507492。
set -euo pipefail

DATA_DIR="${1:-/data/neon-heart/data}"
ARCHIVE_NAME="${2:-backup-archive-20261206.tar}"
EXPECT_MEMBERS="${3:-0}"
EXPECT_BYTES="${4:-0}"

if [ "$ARCHIVE_NAME" = "backup-archive-20261206.tar" ]; then
  [ "$EXPECT_MEMBERS" -eq 0 ] && EXPECT_MEMBERS=50
  [ "$EXPECT_BYTES" -eq 0 ] && EXPECT_BYTES=54507492
fi

fail() { echo "BACKUP PACK FAIL | $*" >&2; exit 2; }

cd "$DATA_DIR" || fail "no-data-dir $DATA_DIR"
TARGET=$(cat ../VERSION 2>/dev/null | tr -d '\r\n' || true)
[ -n "$TARGET" ] || fail "no-online-version"

ARCHIVE="$DATA_DIR/$ARCHIVE_NAME"
MANIFEST="${ARCHIVE%.tar}.sha256"
[ ! -e "$ARCHIVE" ] || fail "archive-exists $ARCHIVE"
[ ! -e "$MANIFEST" ] || fail "manifest-exists $MANIFEST"

TMP=$(mktemp -d "$DATA_DIR/.pack-XXXXXX")
trap 'rm -rf "$TMP"' EXIT
LIST="$TMP/members.txt"
KEEP="$TMP/keep.txt"
: > "$LIST"
: > "$KEEP"

COUNT=0
BYTES=0
KEEP_COUNT=0
shopt -s nullglob
for f in site-backup-before-v*.tgz; do
  [ -e "$f" ] || continue
  size=$(stat -c %s "$f")
  gzip -t "$f" >/dev/null 2>&1 || fail "bad-gzip $f"
  list=$(tar -tzf "$f" 2>/dev/null) || fail "bad-tar $f"
  entries=$(printf '%s\n' "$list" | sed '/^$/d' | wc -l)
  vpath=$(printf '%s\n' "$list" | grep -E '(^|/)VERSION$' | head -1 || true)
  if [ -n "$vpath" ]; then
    ver=$(tar -xOf "$f" "$vpath" 2>/dev/null || true)
    ver=$(printf '%s' "$ver" | tr -d '\r\n')
  else
    ver=none
  fi
  [ -n "$ver" ] || ver=none
  server=$(printf '%s\n' "$list" | grep -cE '(^|/)server/' || true)
  index=$(printf '%s\n' "$list" | grep -cE '(^|/)server/index\.mjs$' || true)
  assets=$(printf '%s\n' "$list" | grep -cE '(^|/)assets/' || true)
  privacy=$(printf '%s\n' "$list" | grep -cE '(^|/)privacy\.html$' || true)
  sitemap=$(printf '%s\n' "$list" | grep -cE '(^|/)sitemap\.xml$' || true)
  nested=$(printf '%s\n' "$list" | grep -cE '^neon-heart/' || true)
  full=n
  if [ "$entries" -ge 80 ] && { [ "$server" -gt 0 ] || [ "$assets" -gt 0 ]; }; then
    full=y
  fi
  if [ "$full" = y ] && [ "$ver" = "$TARGET" ] && [ "$nested" -eq 0 ] && [ "$index" -gt 0 ] && [ "$privacy" -gt 0 ] && [ "$sitemap" -gt 0 ]; then
    echo "$f" >> "$KEEP"
    KEEP_COUNT=$((KEEP_COUNT + 1))
  else
    echo "$f" >> "$LIST"
    COUNT=$((COUNT + 1))
    BYTES=$((BYTES + size))
  fi
done

[ "$KEEP_COUNT" -ge 1 ] || fail "keep-not-found"
[ "$COUNT" -gt 0 ] || fail "no-candidates"
if [ "$EXPECT_MEMBERS" -gt 0 ] && [ "$COUNT" -ne "$EXPECT_MEMBERS" ]; then
  fail "members-mismatch $COUNT != $EXPECT_MEMBERS"
fi
if [ "$EXPECT_BYTES" -gt 0 ] && [ "$BYTES" -ne "$EXPECT_BYTES" ]; then
  fail "bytes-mismatch $BYTES != $EXPECT_BYTES"
fi

# 1) 先对源文件生成清单，再打不压缩 tar。
while IFS= read -r f; do sha256sum "$f"; done < "$LIST" > "$TMP/manifest"
tar -cf "$TMP/archive.tar" -T "$LIST"
tar -tf "$TMP/archive.tar" > "$TMP/tar.list"
sort "$LIST" > "$TMP/members.sorted"
sort "$TMP/tar.list" > "$TMP/tar.sorted"
cmp -s "$TMP/members.sorted" "$TMP/tar.sorted" || fail "member-list-mismatch"

TAR_MEMBERS=$(wc -l < "$TMP/tar.list")
[ "$TAR_MEMBERS" -eq "$COUNT" ] || fail "tar-members $TAR_MEMBERS != $COUNT"
TAR_BYTES=$(tar -tvf "$TMP/archive.tar" | awk '{s+=$3} END {print s+0}')
[ "$TAR_BYTES" -eq "$BYTES" ] || fail "tar-bytes $TAR_BYTES != $BYTES"

# 2) 保留包不能出现在合包里。
while IFS= read -r k; do
  if grep -Fxq "$k" "$TMP/tar.list"; then
    fail "keep-in-archive $k"
  fi
done < "$KEEP"

# 3) 清单全量校验 + 抽 1 份从合包重算 SHA。
( cd "$DATA_DIR" && sha256sum -c "$TMP/manifest" >/dev/null ) || fail "manifest-check"
SAMPLE=$(head -1 "$LIST")
WANT=$(awk -v n="$SAMPLE" '$2 == n {print $1}' "$TMP/manifest")
GOT=$(tar -xOf "$TMP/archive.tar" "$SAMPLE" | sha256sum | awk '{print $1}')
[ -n "$WANT" ] && [ "$WANT" = "$GOT" ] || fail "sample-sha-mismatch $SAMPLE"

# 4) 原子落盘；只新增，不覆盖。
mv "$TMP/archive.tar" "$ARCHIVE"
mv "$TMP/manifest" "$MANIFEST"
[ -f "$ARCHIVE" ] && [ -f "$MANIFEST" ] || fail "final-missing"

echo "BACKUP PACK | members $COUNT | bytes $BYTES | verify y | keep-out y | path $ARCHIVE"
echo "PACK DETAIL | keep $KEEP_COUNT | manifest $MANIFEST | sample $SAMPLE | sample-sha ok | archive-bytes $(stat -c %s "$ARCHIVE")"
