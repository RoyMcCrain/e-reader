CREATE TABLE `reading_statuses` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`status` text NOT NULL,
	`updated_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `book_id`)
);
--> statement-breakpoint
INSERT INTO `reading_statuses` (`user_id`, `book_id`, `status`, `updated_at`)
SELECT `user_id`, `book_id`,
	CASE WHEN `updated_at` <= 1796440664 THEN 'finished' ELSE 'reading' END,
	`updated_at`
FROM `reading_positions`;
