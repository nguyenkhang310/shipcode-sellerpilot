-- Table layout of the team's own shop (UTE MALL). Layout only: no row is ever copied from it.
CREATE TABLE user (
	id INTEGER NOT NULL, 
	username VARCHAR(150) NOT NULL, 
	email VARCHAR(150) NOT NULL, 
	password_hash VARCHAR(256) NOT NULL, 
	role VARCHAR(50), reset_token VARCHAR(100), reset_token_expires DATETIME, 
	PRIMARY KEY (id), 
	UNIQUE (username), 
	UNIQUE (email)
);
CREATE TABLE category (
	id INTEGER NOT NULL, 
	name VARCHAR(100) NOT NULL, slug VARCHAR(120), parent_id INTEGER, icon VARCHAR(80), image_url VARCHAR(500), display_order INTEGER DEFAULT 0, 
	PRIMARY KEY (id)
);
CREATE TABLE contact (
	id INTEGER NOT NULL, 
	name VARCHAR(150) NOT NULL, 
	email VARCHAR(150) NOT NULL, 
	subject VARCHAR(200), 
	message TEXT NOT NULL, 
	created_at DATETIME, 
	PRIMARY KEY (id)
);
CREATE TABLE product (
	id INTEGER NOT NULL, 
	name VARCHAR(200) NOT NULL, 
	description TEXT, 
	price FLOAT NOT NULL, 
	old_price FLOAT, 
	image_url VARCHAR(500), 
	category_id INTEGER NOT NULL, 
	is_new BOOLEAN, 
	is_on_sale BOOLEAN, stock INTEGER DEFAULT 100, created_at DATETIME, extra_images TEXT, video_url VARCHAR(500), sizes TEXT, subcategory VARCHAR(100), sku VARCHAR(100), slug VARCHAR(220), source VARCHAR(50) DEFAULT 'manual', source_id VARCHAR(100), source_url VARCHAR(500), vendor VARCHAR(150), material VARCHAR(300), currency VARCHAR(10) DEFAULT 'VND', rating FLOAT, rating_count INTEGER DEFAULT 0, status VARCHAR(20) DEFAULT 'active', shop_id INTEGER, sold_count INTEGER DEFAULT 0, location VARCHAR(120), attributes_json TEXT, is_featured BOOLEAN DEFAULT 0, historical_sold_count INTEGER NOT NULL DEFAULT 0, 
	PRIMARY KEY (id), 
	FOREIGN KEY(category_id) REFERENCES category (id)
);
CREATE TABLE cart (
	id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES user (id)
);
CREATE TABLE "order" (
	id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	total_amount FLOAT NOT NULL, 
	status VARCHAR(50), 
	created_at DATETIME, shipping_name VARCHAR(150), shipping_phone VARCHAR(30), shipping_address VARCHAR(500), note VARCHAR(500), payment_method VARCHAR(50) DEFAULT 'COD', payment_status VARCHAR(50) DEFAULT 'unpaid', payment_ref VARCHAR(200), shop_id INTEGER, checkout_reference VARCHAR(64), shipping_fee FLOAT NOT NULL DEFAULT 0, discount_amount FLOAT NOT NULL DEFAULT 0, 
	PRIMARY KEY (id), 
	FOREIGN KEY(user_id) REFERENCES user (id)
);
CREATE TABLE cart_item (
	id INTEGER NOT NULL, 
	cart_id INTEGER NOT NULL, 
	product_id INTEGER NOT NULL, 
	quantity INTEGER, variant_id INTEGER, 
	PRIMARY KEY (id), 
	FOREIGN KEY(cart_id) REFERENCES cart (id), 
	FOREIGN KEY(product_id) REFERENCES product (id)
);
CREATE TABLE order_item (
	id INTEGER NOT NULL, 
	order_id INTEGER NOT NULL, 
	product_id INTEGER NOT NULL, 
	quantity INTEGER NOT NULL, 
	price FLOAT NOT NULL, variant_id INTEGER, sku VARCHAR(100), variant_title VARCHAR(200), 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES "order" (id), 
	FOREIGN KEY(product_id) REFERENCES product (id)
);
CREATE TABLE review (
	id INTEGER NOT NULL, 
	product_id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	rating INTEGER NOT NULL, 
	comment TEXT, 
	created_at DATETIME, seller_reply TEXT, replied_at DATETIME, is_demo BOOLEAN NOT NULL DEFAULT 0, 
	PRIMARY KEY (id), 
	FOREIGN KEY(product_id) REFERENCES product (id), 
	FOREIGN KEY(user_id) REFERENCES user (id)
);
CREATE TABLE payment_transaction (
	id INTEGER NOT NULL, 
	order_id INTEGER NOT NULL, 
	provider VARCHAR(50) NOT NULL, 
	amount FLOAT NOT NULL, 
	status VARCHAR(50), 
	provider_ref VARCHAR(200), 
	raw_request TEXT, 
	raw_response TEXT, 
	created_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(order_id) REFERENCES "order" (id)
);
CREATE TABLE wishlist_item (
	id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	product_id INTEGER NOT NULL, 
	created_at DATETIME, 
	PRIMARY KEY (id), 
	CONSTRAINT uq_wishlist_user_product UNIQUE (user_id, product_id), 
	FOREIGN KEY(user_id) REFERENCES user (id), 
	FOREIGN KEY(product_id) REFERENCES product (id)
);
CREATE TABLE coupon (
	id INTEGER NOT NULL, 
	code VARCHAR(50) NOT NULL, 
	coupon_type VARCHAR(20) NOT NULL, 
	value FLOAT NOT NULL, 
	min_subtotal FLOAT NOT NULL, 
	is_active BOOLEAN, 
	expires_at DATETIME, 
	max_uses INTEGER, 
	used_count INTEGER NOT NULL, 
	created_at DATETIME, shop_id INTEGER, 
	PRIMARY KEY (id)
);
CREATE TABLE product_variant (
	id INTEGER NOT NULL, 
	product_id INTEGER NOT NULL, 
	sku VARCHAR(100) NOT NULL, 
	title VARCHAR(200) NOT NULL, 
	size VARCHAR(80), 
	color VARCHAR(100), 
	price FLOAT NOT NULL, 
	old_price FLOAT, 
	stock INTEGER NOT NULL, 
	is_active BOOLEAN NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(product_id) REFERENCES product (id)
);
CREATE TABLE shop (
	id INTEGER NOT NULL, 
	slug VARCHAR(120) NOT NULL, 
	name VARCHAR(180) NOT NULL, 
	description TEXT, 
	logo_url VARCHAR(500), 
	cover_url VARCHAR(500), 
	location VARCHAR(120) NOT NULL, 
	category_label VARCHAR(120), 
	rating FLOAT NOT NULL, 
	follower_count INTEGER NOT NULL, 
	response_rate INTEGER NOT NULL, 
	is_verified BOOLEAN NOT NULL, 
	is_sellerpilot BOOLEAN NOT NULL, 
	status VARCHAR(20) NOT NULL, 
	created_at DATETIME, shipping_address VARCHAR(500), phone VARCHAR(30), contact_email VARCHAR(180), vacation_mode BOOLEAN NOT NULL DEFAULT 0, 
	PRIMARY KEY (id)
);
CREATE TABLE shop_member (
	id INTEGER NOT NULL, 
	shop_id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	role VARCHAR(30) NOT NULL, 
	PRIMARY KEY (id), 
	FOREIGN KEY(shop_id) REFERENCES shop (id), 
	UNIQUE (user_id), 
	FOREIGN KEY(user_id) REFERENCES user (id)
);
CREATE TABLE shop_follow (
	id INTEGER NOT NULL, 
	shop_id INTEGER NOT NULL, 
	user_id INTEGER NOT NULL, 
	PRIMARY KEY (id), 
	UNIQUE (shop_id, user_id), 
	FOREIGN KEY(shop_id) REFERENCES shop (id), 
	FOREIGN KEY(user_id) REFERENCES user (id)
);
CREATE TABLE conversation (
	id INTEGER NOT NULL, 
	shop_id INTEGER NOT NULL, 
	buyer_id INTEGER NOT NULL, 
	updated_at DATETIME, 
	PRIMARY KEY (id), 
	UNIQUE (shop_id, buyer_id), 
	FOREIGN KEY(shop_id) REFERENCES shop (id), 
	FOREIGN KEY(buyer_id) REFERENCES user (id)
);
CREATE TABLE return_request (
	id INTEGER NOT NULL, 
	order_id INTEGER NOT NULL, 
	reason TEXT NOT NULL, 
	status VARCHAR(30) NOT NULL, 
	seller_note TEXT, 
	created_at DATETIME, 
	PRIMARY KEY (id), 
	UNIQUE (order_id), 
	FOREIGN KEY(order_id) REFERENCES "order" (id)
);
CREATE TABLE seller_activity (
	id INTEGER NOT NULL, 
	shop_id INTEGER NOT NULL, 
	user_id INTEGER, 
	action VARCHAR(500) NOT NULL, 
	created_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(shop_id) REFERENCES shop (id), 
	FOREIGN KEY(user_id) REFERENCES user (id)
);
CREATE TABLE message (
	id INTEGER NOT NULL, 
	conversation_id INTEGER NOT NULL, 
	sender_id INTEGER NOT NULL, 
	from_seller BOOLEAN NOT NULL, 
	body TEXT NOT NULL, 
	created_at DATETIME, 
	PRIMARY KEY (id), 
	FOREIGN KEY(conversation_id) REFERENCES conversation (id), 
	FOREIGN KEY(sender_id) REFERENCES user (id)
);
CREATE INDEX ix_payment_transaction_order_id ON payment_transaction (order_id);
CREATE INDEX ix_wishlist_item_product_id ON wishlist_item (product_id);
CREATE INDEX ix_wishlist_item_user_id ON wishlist_item (user_id);
CREATE UNIQUE INDEX ix_coupon_code ON coupon (code);
CREATE UNIQUE INDEX ix_product_variant_sku ON product_variant (sku);
CREATE INDEX ix_product_variant_product_id ON product_variant (product_id);
CREATE UNIQUE INDEX ix_product_sku ON product(sku);
CREATE UNIQUE INDEX ix_product_slug ON product(slug);
CREATE INDEX ix_product_source_id ON product(source_id);
CREATE INDEX ix_cart_item_variant_id ON cart_item(variant_id);
CREATE UNIQUE INDEX ix_shop_slug ON shop (slug);
CREATE INDEX ix_shop_is_sellerpilot ON shop (is_sellerpilot);
CREATE INDEX ix_shop_status ON shop (status);
CREATE INDEX ix_product_shop_id ON product(shop_id);
CREATE UNIQUE INDEX ix_category_slug ON category(slug);
CREATE INDEX ix_category_parent_id ON category(parent_id);
CREATE INDEX ix_order_shop_id ON 'order'(shop_id);
CREATE INDEX ix_shop_member_shop_id ON shop_member (shop_id);
CREATE INDEX ix_shop_follow_shop_id ON shop_follow (shop_id);
CREATE INDEX ix_conversation_buyer_id ON conversation (buyer_id);
CREATE INDEX ix_conversation_shop_id ON conversation (shop_id);
CREATE INDEX ix_seller_activity_shop_id ON seller_activity (shop_id);
CREATE INDEX ix_message_conversation_id ON message (conversation_id);
CREATE UNIQUE INDEX uq_review_buyer_product ON review(product_id,user_id);
