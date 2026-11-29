CREATE TABLE `read_later_series` (
	`user_id` text NOT NULL,
	`series` text NOT NULL,
	`saved_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `series`)
);
