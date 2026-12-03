
const CART_KEY = "kharisbooks_cart";
const CART_UPDATED_EVENT = "cartUpdated";

export function getCart() {
  if (typeof window === "undefined") return [];

  try {
    const cart = JSON.parse(localStorage.getItem(CART_KEY) || "[]");
    return Array.isArray(cart) ? cart : [];
  } catch {
    return [];
  }
}

function saveCart(cart) {
  localStorage.setItem(CART_KEY, JSON.stringify(cart));

  // Notify other components in the same browser tab.
  window.dispatchEvent(new Event(CART_UPDATED_EVENT));
}

export function addBookToCart(book) {
  const cart = getCart();

  // Digital books should only appear once in the cart.
  const alreadyAdded = cart.some((item) => item.id === book.id);

  if (alreadyAdded) {
    return { success: true, alreadyAdded: true };
  }

  const newItem = {
    id: book.id,
    slug: book.slug,
    title: book.title,
    author: book.author,
    coverImage: book.coverImage,
    price: book.price,
    currency: book.currency || "GHS",
    format: book.format || "PDF",
  };

  saveCart([...cart, newItem]);

  return { success: true, alreadyAdded: false };
}

export function removeBookFromCart(bookId) {
  const updatedCart = getCart().filter((item) => item.id !== bookId);
  saveCart(updatedCart);
}

export function clearCart() {
  saveCart([]);
}

export { CART_UPDATED_EVENT };
