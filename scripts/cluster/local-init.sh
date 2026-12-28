#!/bin/sh
set -eu

export BEACONHS_APP_PASSWORD=beaconhs_app
export BEACONHS_SUPER_PASSWORD=beaconhs_super
export BEACONHS_AUTH_PASSWORD=beaconhs_auth
export BEACONHS_MIGRATOR_PASSWORD=beaconhs_migrator
export BEACONHS_BACKUP_PASSWORD=beaconhs_backup
psql --username "$POSTGRES_USER" --dbname postgres -f /opt/beaconhs/provision.sql
