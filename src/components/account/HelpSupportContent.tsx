"use client";

import Link from "next/link";
import { Mail } from "lucide-react";
import { AccountHubIcon } from "@/components/ui/icons/account-hub";
import AccountLoginPrompt from "@/components/account/AccountLoginPrompt";
import { useAuth } from "@/contexts/AuthProvider";

type HelpSupportContentProps = {
  embedded?: boolean;
};

const WHATSAPP_NUMBER = "918797787877";
const SUPPORT_EMAIL = "owegonline@oweg.in";

const QUICK_HELP_TILES = [
  {
    label: "Track orders",
    description: "View status and delivery updates",
    href: "/account/orders",
    icon: "package" as const,
  },
  {
    label: "Browse FAQ",
    description: "Answers to common questions",
    href: "/faq",
    icon: "faq" as const,
  },
  {
    label: "Chat on WhatsApp",
    description: "Quick help from our team",
    href: `https://wa.me/${WHATSAPP_NUMBER}`,
    icon: "whatsapp-message" as const,
    external: true,
  },
];

const POPULAR_QUESTIONS = [
  { label: "How do I track my order?", href: "/faq" },
  { label: "What is the return policy?", href: "/faq" },
  { label: "How do I cancel an order?", href: "/faq" },
  { label: "Payment and refund help", href: "/faq" },
];

export default function HelpSupportContent({ embedded = false }: HelpSupportContentProps) {
  const { customer } = useAuth();
  if (!customer) {
    return (
      <AccountLoginPrompt
        redirect="/account/help"
        title="Sign in for help & support"
        description="Please log in to track your orders and view support options."
      />
    );
  }

  const wrapperClass = embedded ? "space-y-5" : "mx-auto max-w-5xl space-y-6 px-4 py-10";

  return (
    <div className={wrapperClass}>
      {!embedded ? (
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#EAF8E7]">
            <AccountHubIcon name="help-and-support" size={22} className="h-[22px] w-[22px]" />
          </div>
          <div>
            <h1 className="text-2xl font-semibold text-[#1F2A33]">Help & Support</h1>
            <p className="text-sm text-gray-600">We are here when you need us.</p>
          </div>
        </div>
      ) : null}

      <div className="grid gap-3 sm:grid-cols-3">
        {QUICK_HELP_TILES.map((tile) => {
          const className =
            "group flex flex-col rounded-2xl border border-gray-200 bg-white p-4 shadow-sm transition hover:border-[#66C940] hover:shadow-md";
          const inner = (
            <>
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF8E7] transition group-hover:bg-[#dff5d8]">
                <AccountHubIcon name={tile.icon} size={22} className="h-[22px] w-[22px]" />
              </div>
              <p className="mt-3 font-semibold text-[#1F2A33]">{tile.label}</p>
              <p className="mt-1 text-sm text-gray-500">{tile.description}</p>
            </>
          );

          if (tile.external) {
            return (
              <a
                key={tile.label}
                href={tile.href}
                target="_blank"
                rel="noopener noreferrer"
                className={className}
              >
                {inner}
              </a>
            );
          }

          return (
            <Link key={tile.label} href={tile.href} className={className}>
              {inner}
            </Link>
          );
        })}
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm md:p-6">
        <div className="mb-4 flex items-center gap-2">
          <AccountHubIcon name="account-help" size={20} className="h-5 w-5" />
          <h3 className="text-base font-semibold text-[#1F2A33]">Contact us</h3>
        </div>
        <p className="text-sm text-gray-600">
          Reach our support team by email and we will get back to you as soon as possible.
        </p>
        <div className="mt-4">
          <a
            href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(SUPPORT_EMAIL)}`}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center gap-2 rounded-full border border-[#66C940]/30 bg-[#EAF8E7] px-4 py-2.5 text-sm font-semibold text-[#398e25] transition hover:bg-[#dff5d8]"
          >
            <Mail className="h-4 w-4" aria-hidden="true" />
            <span className="break-all">{SUPPORT_EMAIL}</span>
          </a>
        </div>
      </div>

      <div className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm md:p-6">
        <div className="mb-4 flex items-center gap-2">
          <AccountHubIcon name="faq" size={20} className="h-5 w-5" />
          <h3 className="text-base font-semibold text-[#1F2A33]">Popular questions</h3>
        </div>
        <div className="space-y-2">
          {POPULAR_QUESTIONS.map((question) => (
            <Link
              key={question.label}
              href={question.href}
              className="flex items-center justify-between rounded-xl border border-gray-100 px-4 py-3 text-sm font-medium text-[#1F2A33] transition hover:border-[#66C940]/40 hover:bg-[#EAF8E7]/40"
            >
              <span>{question.label}</span>
              <AccountHubIcon name="more-options" size={16} className="h-4 w-4 opacity-50" />
            </Link>
          ))}
        </div>
      </div>
    </div>
  );
}
