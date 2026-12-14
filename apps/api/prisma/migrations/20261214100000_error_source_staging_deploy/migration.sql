-- 9d-1: a failed home staging deploy is reported to the system screen under its own source.
ALTER TYPE "error_event_source" ADD VALUE IF NOT EXISTS 'staging_deploy';
