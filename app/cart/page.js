
import Header from "@/components/layout/Header";
import Footer from "@/components/layout/Footer";
import CartPage from "@/components/cart/CartPage";

export const metadata = {
  title: "Shopping Cart",
  description: "Review the books in your KharisBooks shopping cart.",
};

export default function Cart() {
  return (
    <div className="min-h-screen bg-[#F5F7FA]">
      <Header />
      <CartPage />
      <Footer />
    </div>
  );
}
