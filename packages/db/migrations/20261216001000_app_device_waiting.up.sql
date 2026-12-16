-- When the open app last waited for work on this device (docs/features/sync.md, "While the app
-- stays open"). The open app waits for its next work, one wait after another
-- (`waitForPhoneWork`), and each wait notes its time here: a time moments old says the app is
-- open on the device right now, which is when the worker's dispatcher asks for its
-- marketplaces' sales and listings to be read again. A claim does not count: the app also
-- claims while it is closed (a background refresh, overnight on the charger).
--
-- Null for a device that never waited (an app from before the wait, or one never opened since).
alter table app_device add column waiting_at timestamptz;
