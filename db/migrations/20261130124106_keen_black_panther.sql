CREATE TABLE `library_book_edits` (
	`book_id` text PRIMARY KEY NOT NULL,
	`changes` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `library_edit_state` (
	`id` integer PRIMARY KEY NOT NULL,
	`revision` text NOT NULL
);
--> statement-breakpoint
INSERT INTO `library_edit_state` (`id`, `revision`) VALUES (1, 'initial');
