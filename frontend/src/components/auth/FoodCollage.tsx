interface FoodCollageProps {
  className?: string;
  variant?: "login" | "register";
}

export function FoodCollage({
  className = "",
  variant = "login",
}: FoodCollageProps) {
  const isRegister = variant === "register";

  const image = isRegister
    ? "Restaurant%20Design.jpg"
    : "download%20(3).jpg";

  const heading = isRegister
    ? "A smarter workspace for your restaurant."
    : "Smarter restaurants. Better experiences.";

  const description = isRegister
    ? "Connect with your team and simplify restaurant operations."
    : "Monitor tables, coordinate service and manage your restaurant with TableSense.";

  return (
    <div
      className={`relative isolate flex h-full min-h-[280px] w-full min-w-0 flex-col justify-end overflow-hidden rounded-2xl bg-neutral-900 sm:min-h-[340px] sm:rounded-3xl lg:min-h-[480px] ${className}`}
    >
      <img
        src={`${import.meta.env.BASE_URL}${image}`}
        alt="Restaurant interior"
        className="absolute inset-0 h-full w-full object-cover object-center"
        fetchPriority="high"
      />

      <div
        className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/40 to-black/5"
        aria-hidden="true"
      />

      <div className="relative z-10 w-full p-5 sm:p-7 md:p-8 xl:p-10 2xl:p-12">
        <div
          className="mb-4 h-1 w-10 rounded-full bg-brand-500 sm:mb-5 sm:w-12"
          aria-hidden="true"
        />

        <h2 className="max-w-xl text-balance break-words text-2xl font-bold leading-tight tracking-tight text-white sm:text-3xl xl:text-4xl 2xl:text-5xl">
          {heading}
        </h2>

        <p className="mt-3 max-w-md text-xs leading-relaxed text-white/80 sm:mt-4 sm:text-sm 2xl:text-base">
          {description}
        </p>
      </div>
    </div>
  );
}

export default FoodCollage;