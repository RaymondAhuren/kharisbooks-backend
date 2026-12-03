
import HomePage from "@/components/home/HomePage";

// Fetch the latest catalogue on each homepage request.
export const dynamic = "force-dynamic";

export default function Home() {
  return <HomePage />;
}
