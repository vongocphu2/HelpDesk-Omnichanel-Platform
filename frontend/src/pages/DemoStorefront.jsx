import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  BadgeCheck,
  MessageCircle,
  ShoppingBag,
  Sparkles,
  Truck,
  X,
} from "lucide-react";
import { mountHelpDeskWidget } from "../widget.js";

const stores = {
  "shop-a": {
    name: "Shop Quần Áo A",
    category: "THỜI TRANG THIẾT KẾ",
    description: "Những thiết kế tối giản, chất liệu chọn lọc cho phong cách mỗi ngày.",
    hero: "Mặc đẹp theo\ncách của bạn.",
    accent: "storefront-apparel",
    siteKeyEnv: "VITE_DEMO_SHOP_A_SITE_KEY",
    products: [
      { name: "Áo Blazer Linen", type: "Áo khoác · 3 màu", price: 890000, tag: "BÁN CHẠY", visual: "product-blazer" },
      { name: "Sơ Mi Oxford", type: "Áo sơ mi · 4 màu", price: 490000, tag: "MỚI", visual: "product-shirt" },
      { name: "Quần Ống Suông", type: "Quần dài · 3 màu", price: 650000, tag: "", visual: "product-trousers" },
      { name: "Túi Tote Canvas", type: "Phụ kiện · 2 màu", price: 290000, tag: "", visual: "product-tote" },
    ],
  },
  "shop-b": {
    name: "Shop Phụ Kiện B",
    category: "PHỤ KIỆN & QUÀ TẶNG",
    description: "Điểm nhấn nhỏ, khác biệt lớn — chọn món quà dành riêng cho bạn.",
    hero: "Hoàn thiện\nchất riêng.",
    accent: "storefront-accessories",
    siteKeyEnv: "VITE_DEMO_SHOP_B_SITE_KEY",
    products: [
      { name: "Túi Đeo Mini", type: "Túi xách · 3 màu", price: 590000, tag: "BÁN CHẠY", visual: "product-mini-bag" },
      { name: "Vòng Cổ Ánh Bạc", type: "Trang sức · Bạc 925", price: 420000, tag: "MỚI", visual: "product-necklace" },
      { name: "Kính Mát Retro", type: "Kính mắt · 2 màu", price: 350000, tag: "", visual: "product-sunglasses" },
      { name: "Ví Cầm Tay", type: "Ví · Da thuần chay", price: 480000, tag: "", visual: "product-wallet" },
    ],
  },
};

const formatPrice = (price) =>
  `${new Intl.NumberFormat("vi-VN").format(price)} ₫`;

function SupportWidget({ store, siteKey }) {
  const [open, setOpen] = useState(false);
  const hostRef = useRef(null);

  useEffect(() => {
    if (!siteKey || !hostRef.current) return undefined;
    const apiUrl = import.meta.env.VITE_API_URL || "http://localhost:3000";
    const instance = mountHelpDeskWidget({
      siteKey,
      apiUrl,
      container: hostRef.current,
    });
    return () => {
      instance?.destroy();
    };
  }, [siteKey]);

  if (siteKey) {
    return <div ref={hostRef} data-demo-widget-host={store.name} />;
  }

  return (
    <div className="demo-support-widget">
      {open && (
        <section className="demo-widget-panel" aria-label={`Hỗ trợ ${store.name}`}>
          <header className="demo-widget-header">
            <div className="demo-widget-brand">
              <span><MessageCircle size={17} /></span>
              <div>
                <strong>Hỗ trợ khách hàng</strong>
                <small>{store.name}</small>
              </div>
            </div>
            <button
              type="button"
              className="demo-widget-close"
              aria-label="Đóng cửa sổ hỗ trợ"
              onClick={() => setOpen(false)}
            >
              <X size={18} />
            </button>
          </header>
          <div className="demo-widget-setup">
            <Sparkles size={22} />
            <strong>Widget đang chờ cấu hình</strong>
            <p>
              Thêm Site Key công khai của Shop vào biến môi trường
              <code>{store.siteKeyEnv}</code> (hoặc <code>?siteKey=...</code>) để nhúng Widget hỗ trợ.
            </p>
            <small>Không dùng API Key trong trình duyệt.</small>
          </div>
        </section>
      )}
      <button
        type="button"
        className="demo-widget-launcher"
        aria-label={open ? "Đóng hỗ trợ" : "Mở hỗ trợ khách hàng"}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? <X size={22} /> : <MessageCircle size={22} />}
        {!open && <span>Hỗ trợ</span>}
      </button>
    </div>
  );
}

export default function DemoStorefront({ shopSlug }) {
  const store = stores[shopSlug];
  const [cartCount, setCartCount] = useState(0);
  const [cartNotice, setCartNotice] = useState("");

  if (!store) {
    return (
      <main className="demo-store-not-found">
        <ShoppingBag size={30} />
        <h1>Không tìm thấy cửa hàng mẫu</h1>
        <p>Chọn một trong hai storefront demo để tiếp tục.</p>
        <a href="/demo-storefront/shop-a">Shop Quần Áo A</a>
        <a href="/demo-storefront/shop-b">Shop Phụ Kiện B</a>
      </main>
    );
  }

  const siteKey =
    new URLSearchParams(window.location.search).get("siteKey")?.trim() ||
    import.meta.env[store.siteKeyEnv] ||
    "";

  const addToCart = (productName) => {
    setCartCount((count) => count + 1);
    setCartNotice(`Đã thêm ${productName} vào giỏ hàng.`);
    window.setTimeout(() => setCartNotice(""), 2200);
  };

  return (
    <main className={`demo-storefront ${store.accent}`}>
      <div className="demo-store-promo">
        Miễn phí giao hàng cho đơn từ 799.000 ₫
        <span> | </span>
        <a href="#products">Khám phá bộ sưu tập <ArrowRight size={12} /></a>
      </div>

      <header className="demo-store-header">
        <a className="demo-store-logo" href={`/demo-storefront/${shopSlug}`}>
          <span className="demo-store-logo-mark">
            {shopSlug === "shop-a" ? "A" : "B"}
          </span>
          <span>{store.name}<small>CỬA HÀNG MINH HỌA</small></span>
        </a>
        <nav className="demo-store-nav" aria-label="Điều hướng cửa hàng">
          <a href="#products">Sản phẩm</a>
          <a href="#story">Câu chuyện</a>
          <a href="#service">Dịch vụ</a>
        </nav>
        <div className="demo-store-actions">
          <a
            href={`/demo-storefront/${shopSlug === "shop-a" ? "shop-b" : "shop-a"}`}
            className="demo-store-switch"
          >
            {shopSlug === "shop-a" ? "Shop Phụ Kiện B" : "Shop Quần Áo A"}
          </a>
          <button type="button" className="demo-cart-button" aria-label={`Giỏ hàng, ${cartCount} sản phẩm`}>
            <ShoppingBag size={19} />
            <span>Giỏ hàng</span>
            <b>{cartCount}</b>
          </button>
        </div>
      </header>

      <section className="demo-store-hero">
        <div className="demo-hero-copy">
          <span className="demo-eyebrow"><i />{store.category}</span>
          <h1>{store.hero}</h1>
          <p>{store.description}</p>
          <a href="#products" className="demo-primary-link">
            Mua sắm ngay <ArrowRight size={16} />
          </a>
          <div className="demo-hero-proof">
            <span><BadgeCheck size={15} /> Sản phẩm tuyển chọn</span>
            <span><Truck size={15} /> Đổi trả trong 7 ngày</span>
          </div>
        </div>
        <div className="demo-hero-art" aria-label={`Bộ sưu tập ${store.name}`}>
          <div className="demo-hero-art-shape demo-art-shape-one" />
          <div className="demo-hero-art-shape demo-art-shape-two" />
          <div className="demo-hero-art-label">
            <span>BỘ SƯU TẬP MỚI</span>
            <strong>01 / 04</strong>
          </div>
          <span className="demo-hero-art-initial">
            {shopSlug === "shop-a" ? "A" : "B"}
          </span>
        </div>
      </section>

      <section className="demo-store-service" id="service">
        <div><Truck size={18} /><span><strong>Giao hàng nhanh</strong><small>Toàn quốc 1–3 ngày</small></span></div>
        <div><BadgeCheck size={18} /><span><strong>Chính hãng</strong><small>Kiểm tra trước khi nhận</small></span></div>
        <div><MessageCircle size={18} /><span><strong>Tư vấn tận tâm</strong><small>Hỗ trợ mỗi ngày 8:00–21:00</small></span></div>
      </section>

      <section className="demo-products-section" id="products">
        <div className="demo-section-heading">
          <div>
            <span className="demo-eyebrow">LỰA CHỌN CỦA CHÚNG TÔI</span>
            <h2>Sản phẩm nổi bật</h2>
          </div>
          <span className="demo-product-count">{store.products.length} sản phẩm</span>
        </div>
        <div className="demo-product-grid">
          {store.products.map((product) => (
            <article className="demo-product-card" key={product.name}>
              <div className={`demo-product-visual ${product.visual}`}>
                {product.tag && <span className="demo-product-tag">{product.tag}</span>}
                <span className="demo-product-monogram">
                  {product.name.slice(0, 1)}
                </span>
              </div>
              <div className="demo-product-info">
                <div>
                  <h3>{product.name}</h3>
                  <p>{product.type}</p>
                </div>
                <strong>{formatPrice(product.price)}</strong>
              </div>
              <button
                type="button"
                className="demo-add-button"
                onClick={() => addToCart(product.name)}
              >
                Thêm vào giỏ <ArrowRight size={15} />
              </button>
            </article>
          ))}
        </div>
        <div className="demo-api-note">
          <span><BadgeCheck size={17} /></span>
          <p>
            Đồng bộ đơn hàng bằng API Key ở backend. Không nhúng API Key vào
            storefront; widget hỗ trợ chỉ sử dụng Site Key công khai.
          </p>
          <code>POST /api/v1/integrations/sync</code>
        </div>
      </section>

      <footer className="demo-store-footer" id="story">
        <span>{store.name} · Cửa hàng minh họa</span>
        <span>Tiện ích Hỗ trợ HelpDesk+</span>
      </footer>

      {cartNotice && <div className="demo-cart-notice" role="status">{cartNotice}</div>}
      <SupportWidget store={store} siteKey={siteKey} />
    </main>
  );
}
