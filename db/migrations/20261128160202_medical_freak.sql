CREATE TABLE `read_later` (
	`user_id` text NOT NULL,
	`book_id` text NOT NULL,
	`saved_at` integer NOT NULL,
	PRIMARY KEY(`user_id`, `book_id`)
);
