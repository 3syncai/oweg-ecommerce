import type { PolicyDocument } from "./types";

export const deleteAccountPolicy: PolicyDocument = {
  badge: "Account deletion",
  title: "Delete your OWEG account",
  intro: [
    "This page explains how to ask Ascent RetechnoIndia Pvt Ltd. (OWEG, the \"Oweg Online Shopping App\" and www.oweg.in) to delete your account and the personal data linked to it.",
  ],
  sections: [
    {
      title: "How to request deletion",
      bullets: [
        "In the app or on oweg.in: sign in, open My Account, scroll to \"Delete account\", tap Delete account and type confirmdeletion to confirm. Your account is deleted straight away.",
        "Or by email:",
        "Send an email to owegonline@oweg.in from the email address registered on your OWEG account, with the subject \"Delete my OWEG account\".",
        "If you signed up with a mobile number, include that number in the email so we can find your account.",
        "We may ask you to confirm your identity (for example, with a one-time password) before deleting anything, so that nobody else can delete your account.",
        "We will delete your account within 30 days of receiving your verified request and confirm by email once it is done.",
      ],
    },
    {
      title: "What is deleted",
      bullets: [
        "Your account profile: name, email address, mobile number and password.",
        "Saved addresses, wishlist and saved cart.",
        "Notification preferences and device push-notification tokens.",
        "Your in-app notification inbox.",
      ],
    },
    {
      title: "What we may keep",
      paragraphs: [
        "Some information cannot be deleted immediately and may be kept only for as long as needed for the purposes below:",
      ],
      bullets: [
        "Order, invoice and payment records, which we keep for as long as Indian accounting, tax and other laws require us to (this period is set by law, not by us).",
        "Records needed to prevent fraud, resolve disputes, handle returns or refunds that are still open, and enforce our Terms of Use.",
        "Data held in secure backups, which is removed when the backups are overwritten.",
      ],
    },
    {
      title: "Before you request deletion",
      bullets: [
        "Deleting your account is permanent. You will lose access to your order history, wallet balance and reward points.",
        "Please wait for any open orders, returns or refunds to complete.",
        "Payments are handled by our payment processor, whose own privacy policy applies to data it holds.",
      ],
    },
    {
      title: "Contact",
      paragraphs: [
        "For any question about your data, email owegonline@oweg.in. You can also read our Privacy Policy at https://oweg.in/privacy-policy.",
      ],
    },
  ],
};
