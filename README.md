# İstanbul Offline

An Android map of Istanbul that works without internet: map, places, walking and driving directions, and public transport by metro, Marmaray, tram, Metrobüs, bus and ferry.

## What it does

- Plans trips across all public transport with several options (fastest, fewest changes, less walking, no bus), real boarding times and arrival time. Leave now or pick a day and time, and switch off transport you do not want.
- Shows the next departures at bus stops and ferry piers, with separate weekday, Saturday and Sunday timetables.
- Lists 27 rail and Metrobüs lines, 795 İETT bus routes and 59 ferry lines (Şehir Hatları, İDO, Turyol, Dentur).
- Press and hold the map to drop a pin, start or end a trip there and see nearby stops. **Nearby** does the same for your location.
- Turn-by-turn walking and driving, plus step-by-step transit journeys.
- Light and dark appearance (About > Auto / Light / Dark).

## Limits

- Bus and Metrobüs times are the March 2026 İETT timetable. Ferry times are the İBB feed that ran to the end of 2024, so check the board at the pier.
- Rail has no public timetable in the data. Rail times are estimates, with service assumed from 06:00 to midnight and night metro on Friday and Saturday nights.
- There is no live traffic, vehicle position or disruption information.

## Build

Needs a JDK (17 or newer), Android SDK build-tools 35.0.0 and platform android-35. No Gradle.

```sh
ANDROID_SDK=~/Library/Android/sdk JAVA_HOME=/path/to/jdk scripts/build_apk.sh IstanbulOffline.apk
```

The script signs with a debug key it creates in `build/`. An APK signed with a different key cannot update an installed copy; uninstall that copy first.

## Test and preview

```sh
node scripts/test_routing.mjs      # journey planner checks with the real data
python3 scripts/dev_server.py      # open http://127.0.0.1:8765 in a browser
```

## Update the transport data

```sh
node scripts/prepare_gtfs.mjs      # downloads missing İBB and OpenStreetMap files
python3 scripts/build_bus.py       # bus and Metrobüs timetable
node scripts/build_ferry.mjs       # ferry timetable and Metrobüs road shape
```

Data: © OpenStreetMap contributors, İBB Open Data, İETT, MetroFlow. See About in the app.
