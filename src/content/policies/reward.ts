import type { PolicyDocument } from "./types";

export const rewardPolicy: PolicyDocument = {
  badge: "Reward Points",
  title: "Rewards & Loyalty Policy",
  intro: ["At OWEG, we believe in rewarding our customers for their continued trust and loyalty. The OWEG Rewards Programme is designed to provide customers with exclusive benefits, reward points, special discounts and additional savings on eligible purchases.", "This policy governs participation in the OWEG Rewards Programme, operated by Ascent Retechno India Private Limited."],
  sections: [
    {
      title: "1. Eligibility",
      paragraphs: [
        "The OWEG Rewards Programme is available to eligible registered customers.",
        "Customers must have an active OWEG account with valid registration details.",
        "Participation in the Rewards Programme is free unless otherwise expressly specified.",
        "Reward points are linked to the customer's registered account.",
        "Customers must comply with the OWEG Terms & Conditions and applicable programme rules.",
      ],
    },
    {
      title: "2. Earning Reward Points",
      paragraphs: [
        "Customers may earn reward points through various eligible activities, including:",
      ],
      bullets: [
        "Purchasing eligible products on OWEG.",
        "Completing their first successful purchase.",
        "Participating in promotional campaigns.",
        "Referring new customers to OWEG.",
        "Participating in special loyalty programmes.",
        "Anniversary and birthday offers.",
        "Festival and seasonal campaigns.",
        "Other promotional activities introduced by OWEG.",
      ],
      subsections: [
        {
          paragraphs: [
            "Reward points will be awarded only where the respective activity is eligible under the applicable programme conditions.",
          ],
        },
      ],
    },
    {
      title: "3. Reward Points Calculation",
      paragraphs: [
        "Reward points will generally be calculated on the eligible net product purchase value after applicable discounts.",
        "Shipping charges, COD charges, installation charges and other service fees will ordinarily be excluded from reward calculations.",
        "Products purchased using reward points may earn additional rewards only on the eligible amount paid by the customer.",
        "Reward rates may vary depending on product categories, brands, sellers and promotional campaigns.",
        "Applicable reward rates will be communicated on the website, mobile application or respective promotional offer.",
      ],
    },
    {
      title: "4. Reward Points Status",
      paragraphs: [
        "Reward points may have the following statuses:",
      ],
      table: {
        headers: ["Status", "Description"],
        rows: [
          ["Pending", "Points earned but awaiting confirmation"],
          ["Available", "Points eligible for redemption"],
          ["Redeemed", "Points utilized against an eligible purchase"],
          ["Expired", "Points no longer available due to expiry"],
          ["Reversed", "Points deducted due to cancellation, return or refund"],
        ],
      },
      subsections: [
        {
          paragraphs: [
            "Points earned through purchases will generally become available after successful delivery and completion of the applicable return period.",
          ],
        },
      ],
    },
    {
      title: "5. Reward Points Redemption",
      paragraphs: [
        "Customers may redeem available reward points against eligible future purchases on OWEG.",
        "Customers must log in to their registered account to redeem reward points.",
        "Available reward points will be displayed in the customer's account.",
        "A minimum redemption balance may apply.",
        "A maximum redemption limit may apply to individual orders.",
        "Reward points may be redeemed only against eligible products.",
        "The applicable redemption value will be displayed before order confirmation.",
        "Reward points cannot ordinarily be applied retrospectively to completed orders.",
      ],
    },
    {
      title: "6. Reward Points Conversion Value",
      paragraphs: [
        "The monetary redemption value of reward points shall be determined by OWEG and communicated through the platform.",
        "Reward points are promotional loyalty benefits and do not constitute cash, deposits or stored monetary funds.",
        "Reward points cannot be withdrawn into a bank account.",
        "Reward points cannot be exchanged for cash.",
        "Reward points cannot be sold, transferred or assigned to another customer unless expressly permitted by OWEG.",
        "Changes to redemption rates will be communicated transparently and handled in accordance with applicable law.",
      ],
    },
    {
      title: "7. Reward Points Validity & Expiry",
      paragraphs: [
        "Reward points may have a specified validity period from the date they become available.",
        "The applicable expiry date will be displayed in the customer's account, wherever available.",
        "Unused reward points will expire upon completion of their applicable validity period.",
        "Expired reward points cannot ordinarily be redeemed or reinstated.",
        "Promotional or bonus reward points may have different validity periods.",
        "OWEG may send expiry reminders through email, SMS, WhatsApp or mobile application notifications.",
      ],
    },
    {
      title: "8. Reward Points & Coupon Codes",
      paragraphs: [
        "Reward points may be combined with coupon codes only where expressly permitted.",
        "Certain promotional offers may restrict simultaneous use of reward points and discount coupons.",
        "Reward points may not be applicable to selected clearance products, special offers or promotional campaigns.",
        "Applicable restrictions will be displayed before order confirmation.",
      ],
    },
    {
      title: "9. Reward Points on Cancelled Orders",
      paragraphs: [
        "If an order is cancelled before successful completion:",
      ],
      bullets: [
        "Pending reward points earned against the cancelled order will be reversed.",
        "Reward points redeemed against the cancelled order will ordinarily be reinstated to the customer's account.",
        "Reinstated points will generally retain their original validity period.",
      ],
      subsections: [
        {
          paragraphs: [
            "Where an order is cancelled due to reasons attributable to OWEG or its seller, reasonable arrangements will be made to restore eligible reward benefits, including where necessary an extension of validity.",
          ],
        },
      ],
    },
    {
      title: "10. Reward Points on Returned Products",
      paragraphs: [
        "If a customer returns a product:",
      ],
      bullets: [
        "Reward points earned against the returned product will be reversed.",
        "In case of a partial return, reward points may be adjusted proportionately.",
        "Reward points redeemed against the returned product will ordinarily be reinstated in proportion to the eligible returned value.",
        "Where previously earned points have already been redeemed, any necessary reward balance adjustment will be communicated to the customer.",
      ],
      subsections: [
        {
          paragraphs: [
            "Reward adjustments shall not unfairly reduce the customer's statutory monetary refund entitlement.",
          ],
        },
      ],
    },
    {
      title: "11. Refunds on Orders Purchased Using Reward Points",
      paragraphs: [
        "For orders purchased using a combination of reward points and monetary payment:",
      ],
      bullets: [
        "The eligible monetary refund will be processed based on the actual amount paid by the customer.",
        "Eligible redeemed reward points will be credited back to the customer's rewards account.",
        "Reward points will not be refunded as cash.",
      ],
      subsections: [
        {
          paragraphs: [
            "Refund processing will be governed by the OWEG Refund Policy and applicable consumer protection laws.",
          ],
        },
      ],
    },
    {
      title: "12. Referral Rewards",
      paragraphs: [
        "OWEG may introduce referral programmes allowing existing customers to earn rewards by inviting new customers.",
        "Referral rewards are subject to the respective campaign conditions.",
        "The referred customer must satisfy the applicable new-customer eligibility requirements.",
        "Referral rewards may become available after the referred customer's first successful eligible purchase and completion of the return period.",
        "Self-referrals, fake accounts and duplicate registrations for claiming referral benefits are prohibited.",
        "Referral rewards may be reversed if the qualifying order is cancelled, returned or identified as fraudulent.",
      ],
    },
    {
      title: "13. Bonus & Promotional Rewards",
      paragraphs: [
        "OWEG may offer additional rewards during special occasions, including:",
      ],
      bullets: [
        "First-purchase campaigns.",
        "Festival sales.",
        "Birthday and anniversary offers.",
        "Seasonal promotions.",
        "Selected brand campaigns.",
        "Special customer loyalty events.",
        "App-exclusive promotions.",
      ],
      subsections: [
        {
          paragraphs: [
            "Bonus reward points may have separate eligibility criteria, redemption restrictions and validity periods.",
          ],
        },
      ],
    },
    {
      title: "14. Non-Eligible Transactions",
      paragraphs: [
        "Reward points may not be earned or redeemed against certain transactions, including:",
      ],
      bullets: [
        "Cancelled or unsuccessful orders.",
        "Returned or refunded products.",
        "Fraudulent transactions.",
        "Gift cards and vouchers, unless specifically permitted.",
        "Shipping and delivery charges.",
        "COD and other service charges.",
        "Selected products or categories excluded under promotional conditions.",
      ],
    },
    {
      title: "15. Reward Points Balance & Transaction History",
      paragraphs: ["Customers may view their reward points balance and transaction history through their registered OWEG account, wherever the feature is available.", "The rewards dashboard may display:"],
      bullets: [
        "Total points earned.",
        "Available reward points.",
        "Pending reward points.",
        "Redeemed reward points.",
        "Expired reward points.",
        "Reversed reward points.",
        "Upcoming expiry dates.",
      ],
      subsections: [
        {
          paragraphs: [
            "Customers should report any discrepancies in their reward balance to OWEG Customer Support.",
          ],
        },
      ],
    },
    {
      title: "16. Fraudulent Activities & Misuse",
      paragraphs: [
        "OWEG strictly prohibits misuse of the Rewards Programme, including:",
      ],
      bullets: [
        "Creating multiple or fake customer accounts.",
        "Generating fraudulent orders.",
        "Self-referrals and unauthorized referral activities.",
        "Manipulating reward calculations.",
        "Exploiting technical errors.",
        "Unauthorized transfer or sale of reward points.",
        "Deliberately misusing cancellation and return facilities to obtain rewards.",
      ],
      subsections: [
        {
          paragraphs: ["Where misuse is reasonably established, OWEG may reverse improperly earned points, restrict reward privileges, suspend the concerned account or take appropriate legal action.", "Genuine customer returns and complaints shall not automatically be treated as misuse."],
        },
      ],
    },
    {
      title: "17. Account Closure & Suspension",
      paragraphs: [
        "If a customer voluntarily closes their OWEG account, unused reward points may lapse in accordance with the applicable programme conditions.",
        "Customers should be informed about the treatment of their available reward balance before voluntary account closure.",
        "In cases of account suspension, access to reward points may be temporarily restricted pending verification.",
      ],
    },
    {
      title: "18. Technical Errors & Reward Adjustments",
      paragraphs: [
        "In the event of incorrect reward allocation, system errors or duplicate credits, OWEG reserves the right to correct the affected reward balance.",
        "Customers will be informed of material adjustments wherever reasonably possible.",
        "Genuinely earned reward points will not be arbitrarily deducted.",
      ],
    },
    {
      title: "19. Modification or Discontinuation of Rewards Programme",
      paragraphs: ["OWEG reserves the right to modify, suspend or discontinue the Rewards Programme in accordance with business requirements and applicable laws.", "Changes may include:"],
      bullets: [
        "Reward earning rates.",
        "Redemption values.",
        "Minimum redemption requirements.",
        "Maximum redemption limits.",
        "Eligible products and categories.",
        "Reward validity periods.",
        "Promotional benefits.",
      ],
      subsections: [
        {
          paragraphs: [
            "Material changes will be communicated through appropriate channels. Reasonable notice and redemption opportunities will be provided for existing valid reward balances where applicable.",
          ],
        },
      ],
    },
    {
      title: "20. Privacy & Data Protection",
      paragraphs: [
        "Customer information collected or processed in connection with the Rewards Programme will be handled in accordance with the OWEG Privacy Policy and applicable data protection laws.",
      ],
    },
    {
      title: "21. Governing Law",
      paragraphs: ["This Rewards & Loyalty Policy shall be governed by the applicable laws of India.", "Nothing in this policy shall restrict the statutory rights and remedies available to customers under applicable consumer protection laws."],
    },
    {
      title: "22. Customer Support",
      paragraphs: [
        "For assistance regarding reward points, redemption, expiry, referral benefits or reward-related discrepancies, please contact:",
      ],
      subsections: [
        {
          title: "OWEG",
          paragraphs: [
            "Owned and Operated by:",
            "Ascent Retechno India Private Limited",
            "Website: https://www.oweg.in",
            "Email: owegonline@oweg.in",
            "Customer Care: +91 8797787877",
          ],
        },
        {
          paragraphs: [
            "Shop. Earn. Redeem. Repeat.",
          ],
        },
      ],
    },
  ],
  footer: "Every Purchase Brings You More Rewards with OWEG.",
};
