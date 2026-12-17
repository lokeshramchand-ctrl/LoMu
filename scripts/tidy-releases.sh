#!/usr/bin/env bash
# Keeps every GitHub release down to what people download: the Windows .exe, the Mac .dmg and
# the Android .apk. The desktop app reads the release itself, so no update yaml is kept.
#  - deletes *.blockmap, the Mac *-mac.zip and every latest*.yml from every release
#  - deletes every release (and its tag) except the latest desktop one and the newest android-vN, which the phone updater reads
#  - attaches the newest Android APK (from the newest android-vN release) to the latest desktop release
# Safe to run again: it only changes what is out of place. Needs GH_TOKEN with contents: write.
set -euo pipefail

repo="${GITHUB_REPOSITORY:?set GITHUB_REPOSITORY to owner/repo}"
releases=$(mktemp)

page=1
while :; do
  batch=$(gh api "repos/$repo/releases?per_page=100&page=$page")
  [ "$(jq length <<<"$batch")" -eq 0 ] && break
  jq -c '.[]' <<<"$batch" >>"$releases"
  page=$((page + 1))
done

# 1. Drop the extras everywhere.
jq -r '.tag_name as $t | .assets[] | select(.name | test("\\.blockmap$|-mac\\.zip$|^latest.*\\.yml$")) | "\(.id)\t\($t)\t\(.name)"' "$releases" |
  while IFS=$'\t' read -r id tag name; do
    echo "delete $tag/$name"
    gh api -X DELETE "repos/$repo/releases/assets/$id"
  done

# 2. Find the newest APK and keep only the latest desktop release and the newest Android release.
latest=$(gh api "repos/$repo/releases/latest" --jq .tag_name)
apk=$(jq -c 'select(.tag_name | test("^android-v[0-9]+$")) | {n: (.tag_name | ltrimstr("android-v") | tonumber), tag: .tag_name, a: (.assets[] | select(.name == "LoMu.apk"))}' "$releases" |
  jq -sc 'sort_by(.n) | last // empty')
src_tag=""
[ -n "$apk" ] && src_tag=$(jq -r .tag <<<"$apk")

if [[ "$latest" =~ ^v[0-9] ]]; then
  jq -r --arg a "$latest" --arg b "$src_tag" '.tag_name | select(. != $a and . != $b)' "$releases" |
    while read -r tag; do
      echo "delete release $tag"
      gh release delete "$tag" --repo "$repo" --yes --cleanup-tag
    done
fi

# 3. Put the newest APK on the latest desktop release.
if [ -z "$apk" ]; then
  echo "no Android release with LoMu.apk yet"
  exit 0
fi
src_id=$(jq -r .a.id <<<"$apk")
src_size=$(jq -r .a.size <<<"$apk")
src_digest=$(jq -r '.a.digest // ""' <<<"$apk")

have=$(jq -c --arg t "$latest" 'select(.tag_name == $t) | .assets[] | select(.name == "LoMu.apk") | {size, digest}' "$releases" | head -n 1)
if [ -n "$have" ] && [ "$(jq -r .size <<<"$have")" = "$src_size" ] && [ "$(jq -r '.digest // ""' <<<"$have")" = "$src_digest" ]; then
  echo "$latest already has the APK from $src_tag"
  exit 0
fi

dir=$(mktemp -d)
gh api -H "Accept: application/octet-stream" "repos/$repo/releases/assets/$src_id" >"$dir/LoMu.apk"
gh release upload "$latest" "$dir/LoMu.apk" --repo "$repo" --clobber
echo "attached LoMu.apk from $src_tag to $latest"
