CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`user` text NOT NULL,
	`salt` text NOT NULL,
	`verifier` text NOT NULL,
	`rescue` text NOT NULL,
	`created` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_user_unique` ON `accounts` (`user`);--> statement-breakpoint
CREATE TABLE `clocks` (
	`uid` text PRIMARY KEY NOT NULL,
	`rev` integer DEFAULT 0 NOT NULL,
	`run` text DEFAULT 'null' NOT NULL,
	`opid` text DEFAULT '' NOT NULL,
	`owner` text DEFAULT '' NOT NULL,
	`updated` integer DEFAULT 0 NOT NULL,
	FOREIGN KEY (`uid`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `devices` (
	`id` text PRIMARY KEY NOT NULL,
	`uid` text NOT NULL,
	`token` text NOT NULL,
	`title` text NOT NULL,
	`created` integer NOT NULL,
	`expires` integer NOT NULL,
	FOREIGN KEY (`uid`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `devices_token_unique` ON `devices` (`token`);--> statement-breakpoint
CREATE INDEX `device_uid` ON `devices` (`uid`,`created`);--> statement-breakpoint
CREATE TABLE `items` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`uid` text NOT NULL,
	`name` text NOT NULL,
	`clock` integer NOT NULL,
	`author` text NOT NULL,
	`payload` text NOT NULL,
	FOREIGN KEY (`uid`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `item_name` ON `items` (`uid`,`name`);--> statement-breakpoint
CREATE INDEX `since` ON `items` (`uid`,`seq`);--> statement-breakpoint
CREATE TABLE `limits` (
	`bucket` text PRIMARY KEY NOT NULL,
	`count` integer NOT NULL,
	`expires` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `expired` ON `limits` (`expires`);
