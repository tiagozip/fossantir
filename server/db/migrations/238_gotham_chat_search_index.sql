create index if not exists gotham_items_message_channel on gotham_items ((data->>'channel'), created_at desc) where kind = 'messages';
