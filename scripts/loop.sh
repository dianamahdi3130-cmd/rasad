#!/usr/bin/env bash
# Watch without pause: one GitHub job runs a check every few minutes for almost six hours,
# instead of starting a new machine (and installing everything again) for every check.
#  - private app (RASAD_CLOUD_URL set): after each check the data and new clips go to the app on
#    Cloudflare; the memory is stored sealed; the public copies on GitHub are closed;
#  - otherwise (until the private app is live): the data goes out on the "live" branch and the
#    site is published when a clip is new, or every ~10 minutes;
#  - when new code reaches main, the loop stops so the next run takes over with that code.
set -uo pipefail

EVERY=${RASAD_EVERY_SECONDS:-150}        # start a check this often (a long check is followed at once)
MINUTES=${RASAD_LOOP_MINUTES:-340}       # GitHub stops a job after 6 hours
GEO=${RASAD_GEO_BUDGET:-150}             # seconds per background facility-map pass (Overpass alone, never EUMETView)
CYCLE_LIMIT=${RASAD_SCAN_TIMEOUT_SECONDS:-210}
GEO_LIMIT=${RASAD_GEO_TIMEOUT_SECONDS:-$((GEO + 30))}
LOCKED=${RASAD_CLOUD_URL:+1}
WATCHED="web rasad scripts config.yaml requirements.txt .github/workflows/rasad.yml"
start_sha=$(git rev-parse HEAD)
# The deploy of the private app moves this mark (deploy-worker.yml). A run that still publishes on
# GitHub stops when it moves, so the next run finds the app and sends to it within minutes, instead
# of at the end of this six-hour run. (The run cannot ask Cloudflare itself: the secrets the owner
# adds while it is running are not in its hands.)
MARK=refs/tags/private-app-deployed
mark_of() {  # never a long wait
  timeout --signal=TERM --kill-after=5s 20s git ls-remote origin "$MARK" 2>/dev/null | cut -f1
}
start_mark=$(mark_of)
end=$((SECONDS + MINUTES * 60))
n=0
closed=""
media_pid=""
picture_pid=""
satpic_pid=""
radar_pid=""
geo_pid=""
last_geo=-600

cleanup_workers() {
  local pid
  for pid in "$media_pid" "$picture_pid" "$satpic_pid" "$radar_pid" "$geo_pid"; do
    [ -n "$pid" ] && kill "$pid" 2>/dev/null || true
  done
  for pid in "$media_pid" "$picture_pid" "$satpic_pid" "$radar_pid" "$geo_pid"; do
    [ -n "$pid" ] && wait "$pid" 2>/dev/null || true
  done
}
trap cleanup_workers EXIT
trap 'exit 143' TERM
trap 'exit 130' INT

# Workers write only staging media or the facility database. The scanner alone owns incidents.
# GNU timeout forwards shutdown to the worker process group, including an active ffmpeg child.
start_media_worker() {
  local left=$(( (end - SECONDS) / 60 ))
  [ "$left" -gt 0 ] || return 0
  timeout --signal=TERM --kill-after=5s "$((left * 60))s" \
    python -m rasad --state _state --site _site media-worker --interval 2 --max-minutes "$left" \
    >> .rasad-media-worker.log 2>&1 &
  media_pid=$!
}
start_media_worker

# Fetch exact finder grids continuously; only the scanner judges the cached pictures.
start_picture_worker() {
  local left=$(( (end - SECONDS) / 60 ))
  [ "$left" -gt 0 ] || return 0
  timeout --signal=TERM --kill-after=5s "$((left * 60))s" \
    python -m rasad --state _state --site _site picture-worker --interval 5 --max-minutes "$left" \
    >> .rasad-picture-worker.log 2>&1 &
  picture_pid=$!
}
start_picture_worker

# The before/after satellite pictures for alerted fires: reads the free Sentinel-2 archive in the
# background, one job at a time, each with its own deadline. The scanner posts the result.
start_satpic_worker() {
  local left=$(( (end - SECONDS) / 60 ))
  [ "$left" -gt 0 ] || return 0
  timeout --signal=TERM --kill-after=5s "$((left * 60))s" \
    python -m rasad --state _state --site _site satpic-worker --interval 60 --max-minutes "$left" \
    >> .rasad-satpic-worker.log 2>&1 &
  satpic_pid=$!
}
start_satpic_worker

# The Hormuz radar (Sentinel-1, the app only): every 20 minutes it asks the Copernicus Data Space
# for a new pass over the strait; the check copies its files into the site. Quiet without its keys.
start_radar_worker() {
  local left=$(( (end - SECONDS) / 60 ))
  [ "$left" -gt 0 ] || return 0
  [ -n "${CDSE_CLIENT_ID:-}" ] && [ -n "${CDSE_CLIENT_SECRET:-}" ] || return 0
  timeout --signal=TERM --kill-after=5s "$((left * 60))s" \
    python -m rasad --state _state --site _site radar-worker --interval 20 --max-minutes "$left" \
    >> .rasad-radar-worker.log 2>&1 &
  radar_pid=$!
}
start_radar_worker

# a finished video (.rasad-media/<job>/result.json) that a post waits for (listed by the check in
# .rasad-media/awaited): true once per job. `hurried` holds the jobs and sea pictures that already
# started a check early, so a failed render or read never makes checks run back to back.
declare -A hurried=()
video_ready() {
  [ -f .rasad-media/awaited ] || return 1
  local job
  while read -r job; do
    [[ "$job" =~ ^[0-9a-f]{64}$ ]] || continue
    [ -n "${hurried[$job]:-}" ] && continue
    if [ -f ".rasad-media/$job/result.json" ]; then
      hurried[$job]=1
      return 0
    fi
  done < .rasad-media/awaited
  return 1
}

while [ "$SECONDS" -lt "$end" ]; do
  t0=$SECONDS
  n=$((n + 1))
  echo "::group::check $n ($(date -u +%H:%M:%S) UTC)"
  # A failed/expired check keeps the previous published data; it cannot hold the loop indefinitely.
  if ! timeout --signal=TERM --kill-after=5s "${CYCLE_LIMIT}s" \
      env RASAD_BACKGROUND_MEDIA=1 python -m rasad --state _state --site _site cycle; then
    echo "check $n failed or exceeded ${CYCLE_LIMIT}s; keeping the last completed feed"
  fi
  if [ -n "$LOCKED" ]; then
    if python -m rasad --state _state --site _site cloud-publish; then
      # the private app has everything: now the public copies can go
      [ -z "$closed" ] && bash scripts/branches.sh lock-public && closed=1
    else
      echo "sending to the private app failed"
    fi
    bash scripts/branches.sh save-state-if-due || echo "saving the memory failed"
  else
    bash scripts/branches.sh save-state-if-due || echo "saving the memory failed"
    bash scripts/branches.sh save-live || echo "publishing the live data failed"
    bash scripts/branches.sh save-site-if-due || echo "publishing the site failed"
  fi
  echo "::endgroup::"
  echo "check $n took $((SECONDS - t0)) s"

  # the video worker must keep running: without it alerts go out with "video in preparation" only
  if [ -n "$media_pid" ] && ! kill -0 "$media_pid" 2>/dev/null; then
    echo "the video worker stopped; starting it again (last lines of its log:)"
    tail -n 5 .rasad-media-worker.log 2>/dev/null || true
    wait "$media_pid" 2>/dev/null || true
    start_media_worker
  fi
  if [ -n "$picture_pid" ] && ! kill -0 "$picture_pid" 2>/dev/null; then
    echo "the picture cache worker stopped; starting it again (last lines of its log:)"
    tail -n 5 .rasad-picture-worker.log 2>/dev/null || true
    wait "$picture_pid" 2>/dev/null || true
    start_picture_worker
  fi
  if [ -n "$satpic_pid" ] && ! kill -0 "$satpic_pid" 2>/dev/null; then
    echo "the satellite picture worker stopped; starting it again (last lines of its log:)"
    tail -n 5 .rasad-satpic-worker.log 2>/dev/null || true
    wait "$satpic_pid" 2>/dev/null || true
    start_satpic_worker
  fi
  if [ -n "$radar_pid" ] && ! kill -0 "$radar_pid" 2>/dev/null; then
    echo "the radar worker stopped; starting it again (last lines of its log:)"
    tail -n 5 .rasad-radar-worker.log 2>/dev/null || true
    wait "$radar_pid" 2>/dev/null || true
    start_radar_worker
  fi

  # Slow Overpass queries never delay publishing or the next satellite check.
  if [ $((SECONDS - last_geo)) -ge 600 ] && { [ -z "$geo_pid" ] || ! kill -0 "$geo_pid" 2>/dev/null; }; then
    [ -n "$geo_pid" ] && wait "$geo_pid" 2>/dev/null || true
    timeout --signal=TERM --kill-after=5s "${GEO_LIMIT}s" \
      python -m rasad --state _state --site _site maintain-geo --budget "$GEO" \
      > .rasad-geo-worker.log 2>&1 &
    geo_pid=$!
    last_geo=$SECONDS
  fi

  # stop only for a change the watching uses (the same paths that start a new run when pushed):
  # anything else (notes, the diagnosis requests) must not leave a gap in the watching
  if git fetch -q origin main 2>/dev/null; then
    new_sha=$(git rev-parse FETCH_HEAD)
    if [ "$new_sha" != "$start_sha" ]; then
      if ! git diff --quiet "$start_sha" "$new_sha" -- $WATCHED 2>/dev/null; then
        echo "new code on main: stopping so the next run uses it"
        break
      fi
      start_sha=$new_sha
    fi
  fi
  if [ -z "$LOCKED" ]; then
    mark=$(mark_of)
    if [ -n "$mark" ] && [ "$mark" != "$start_mark" ]; then
      echo "the private app was deployed: stopping so the next run sends to it"
      break
    fi
  fi
  # The wait for the next check ends early, once per reason: when a video a post is waiting for
  # is made (it follows its post within seconds, not with the next check), or when a new night
  # picture of the priority seas is out (read at once, not up to $EVERY s later).
  next_look=$((SECONDS + 15))
  while [ $((SECONDS - t0)) -lt "$EVERY" ]; do
    if video_ready; then
      echo "a video a post is waiting for is made: checking now"
      sleep 1
      break
    fi
    if [ "$SECONDS" -ge "$next_look" ]; then
      fresh=""
      while read -r slot; do
        if [[ "$slot" =~ ^20[0-9-]+T[0-9:]+Z(/[a-z_]+)?$ ]] && [ -z "${hurried[$slot]:-}" ]; then
          hurried[$slot]=1      # all of them: one check reads them together
          fresh="$fresh $slot"
        fi
      done < <(timeout --signal=TERM --kill-after=5s 25s python -m rasad --state _state --site _site sea-ready 2>/dev/null)
      if [ -n "$fresh" ]; then
        echo "a new picture is out:$fresh: checking now"
        break
      fi
      next_look=$((SECONDS + 30))
    fi
    sleep 2
  done
done
echo "done after $n checks"
