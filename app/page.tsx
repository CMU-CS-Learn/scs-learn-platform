import "@/components/v5/v5.css";
import Skip from "@/components/v5/Skip";
import HomePage from "@/components/v5/HomePage";

// v5 landing (Claude Design, 12/11 review). The previous landing sections are
// still in components/landing; NavBar/Footer there are used by other pages.
export default function Home() {
  return (
    <>
      <Skip />
      <HomePage />
    </>
  );
}
