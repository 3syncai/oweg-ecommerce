import type { PolicyDocument } from "./types";

export const returnsPolicy: PolicyDocument = {
  badge: "Returns Policy",
  title: "Return & Replacement Policy",
  intro: [
    "At OWEG, customer satisfaction is our priority. We strive to ensure that every product delivered meets our customers' expectations. If you experience an issue with your purchase, our Return & Replacement Policy is designed to provide a fair, transparent and convenient resolution.",
  ],
  sections: [
    {
      title: "1. Return Eligibility",
      paragraphs: ["Customers may raise a return or replacement request within 7 calendar days from the date of delivery, subject to the applicable product-specific return policy.", "A product may be eligible for return or replacement under the following circumstances:"],
      bullets: [
        "Product received in damaged or defective condition.",
        "Incorrect product delivered.",
        "Product received with missing parts or accessories.",
        "Product significantly different from its description.",
        "Product received in non-working condition.",
        "Expired, counterfeit or otherwise non-compliant product.",
        "Other circumstances covered under applicable consumer protection laws.",
      ],
    },
    {
      title: "2. Category-Wise Return Policy",
      table: {
        headers: ["Product Category", "Return / Replacement Eligibility"],
        rows: [
          ["Kitchen Appliances", "7 Days – Replacement or Refund for eligible issues"],
          ["Home Appliances", "7 Days – Replacement or Refund for eligible issues"],
          ["Electrical Appliances", "7 Days – Replacement or Refund for eligible issues"],
          ["Cookware & Kitchenware", "7 Days – Return or Replacement"],
          ["Home Utilities", "7 Days – Return or Replacement"],
          ["Computer & Mobile Accessories", "7 Days – Replacement or Refund for eligible issues"],
          ["Toys & Games", "7 Days – Return or Replacement"],
          ["Stationery", "7 Days – Return or Replacement"],
          ["Pooja Articles", "7 Days – Return or Replacement"],
          ["Handbags & Carry Bags", "7 Days – Return or Replacement"],
          ["Healthcare & Personal Care", "Non-returnable for change of mind"],
          ["Lingerie & Intimate Wear", "Non-returnable for hygiene reasons"],
          ["Food & Beverages", "Non-returnable for change of mind"],
          ["Customized Products", "Non-returnable for change of mind"],
          ["Digital Products", "Subject to product-specific terms"],
        ],
      },
      subsections: [
        {
          paragraphs: [
            "Products marked as non-returnable remain eligible for appropriate remedies where they are defective, damaged, incorrect, expired, counterfeit or materially different from their description, as required by applicable law.",
          ],
        },
      ],
    },
    {
      title: "3. Conditions for Return",
      paragraphs: [
        "To facilitate a smooth return process, customers should ensure that:",
      ],
      bullets: [
        "The product is in its original condition, except where use was reasonably necessary to identify a defect.",
        "Original packaging, tags and labels are retained wherever reasonably possible.",
        "All accessories, manuals, warranty cards and complimentary items are included.",
        "Product serial numbers and identification labels have not been intentionally altered.",
        "The original purchase invoice or order details are available.",
        "The product has not been damaged due to customer misuse or unauthorized modifications.",
      ],
      subsections: [
        {
          paragraphs: [
            "All returned products may undergo quality inspection before approval.",
          ],
        },
      ],
    },
    {
      title: "4. Non-Returnable Conditions",
      paragraphs: [
        "Voluntary return or replacement requests may not be accepted in the following circumstances:",
      ],
      bullets: [
        "Damage caused by improper handling or misuse.",
        "Damage caused by unauthorized installation or repair.",
        "Normal wear and tear.",
        "Products intentionally altered or modified by the customer.",
        "Change of mind for products marked as non-returnable or replacement-only.",
        "Incorrect product selection by the customer where change-of-mind returns are not offered.",
        "Products returned outside the applicable voluntary return period.",
        "Products with missing components due to customer actions.",
      ],
      subsections: [
        {
          paragraphs: [
            "These restrictions do not override the customer's statutory consumer rights.",
          ],
        },
      ],
    },
    {
      title: "5. Damaged, Defective or Incorrect Products",
      paragraphs: ["Customers receiving damaged, defective or incorrect products are encouraged to report the issue within 48 hours of delivery for faster resolution.", "Customers may be requested to provide:"],
      bullets: [
        "Order ID.",
        "Product photographs.",
        "Outer packaging photographs.",
        "Shipping label photograph.",
        "Description of the issue.",
        "Unboxing video, if available.",
      ],
      subsections: [
        {
          paragraphs: ["An unboxing video is recommended to assist with verification. However, its absence alone will not result in rejection of a genuine claim.", "The recommended 48-hour reporting period does not automatically invalidate claims made within the applicable return period or under statutory consumer rights."],
        },
      ],
    },
    {
      title: "6. How to Request a Return",
      paragraphs: [
        "Customers can initiate a return request by following these steps:",
      ],
      bullets: [
        "Visit www.oweg.in.",
        "Log in to your registered account.",
        "Navigate to the My Orders section.",
        "Select the relevant order.",
        "Choose the Return or Replacement option, wherever available.",
        "Select the reason for return.",
        "Upload supporting photographs or documents, if required.",
        "Submit the request.",
      ],
      subsections: [
        {
          paragraphs: ["Alternatively, customers may contact OWEG Customer Support for assistance.", "A reference or ticket number will be provided to track the complaint or return request."],
        },
      ],
    },
    {
      title: "7. Return Request Verification",
      paragraphs: ["Upon receiving a return request, OWEG or the concerned seller may verify the product details, supporting documents and reason for return.", "Depending on the product category, verification may include:"],
      bullets: [
        "Photograph or video verification.",
        "Product serial number verification.",
        "Physical quality inspection.",
        "Technical assessment by an authorized service technician.",
        "Manufacturer or seller verification.",
      ],
      subsections: [
        {
          paragraphs: [
            "Customers will be informed about the status of their request and the applicable resolution.",
          ],
        },
      ],
    },
    {
      title: "8. Reverse Pickup",
      paragraphs: [
        "Once the return request is approved, OWEG will arrange a reverse pickup wherever the service is available.",
        "Customers should securely pack the product to prevent transit damage.",
        "The product should be handed over to the authorized courier representative.",
        "Customers are advised to retain the pickup acknowledgment.",
        "Pickup timelines may vary depending on location and courier availability.",
        "If reverse pickup is unavailable, customers may be requested to self-ship the product after receiving instructions from OWEG.",
        "Reasonable return shipping expenses for verified product defects, incorrect deliveries or seller-related issues will be borne by OWEG or the concerned seller.",
      ],
    },
    {
      title: "9. Return Shipping Charges",
      table: {
        headers: ["Return Reason", "Return Shipping Charges"],
        rows: [
          ["Damaged Product Received", "Free"],
          ["Defective Product Received", "Free"],
          ["Incorrect Product Delivered", "Free"],
          ["Missing Parts or Accessories", "Free, where return is required"],
          ["Product Not as Described", "Free"],
          ["Eligible Change-of-Mind Return", "Customer may bear disclosed charges"],
          ["Seller-Related Issue", "Free"],
        ],
      },
      subsections: [
        {
          paragraphs: [
            "Any applicable return shipping charges for voluntary returns will be communicated transparently before processing the return.",
          ],
        },
      ],
    },
    {
      title: "10. Quality Inspection",
      paragraphs: ["Returned products may undergo quality inspection upon receipt at the designated warehouse or seller location.", "The inspection may include:"],
      bullets: [
        "Verification of product condition.",
        "Verification of serial numbers and identification labels.",
        "Checking accessories and components.",
        "Verification of the reported defect or issue.",
        "Identification of unauthorized modifications or customer-induced damage.",
      ],
      subsections: [
        {
          paragraphs: [
            "If a voluntary return does not meet the applicable eligibility conditions, OWEG may reject the request after communicating the reason to the customer.",
          ],
        },
      ],
    },
    {
      title: "11. Replacement Policy",
      paragraphs: [
        "Approved replacement requests will be processed subject to product availability.",
        "Replacement products will ordinarily be of the same brand, model and specifications.",
        "No additional charges will apply for eligible replacements arising from seller-related issues.",
        "If the original product is unavailable, an eligible refund will be processed, or an alternative product may be offered with the customer's consent.",
        "Replacement delivery timelines depend on product availability and delivery location.",
        "Customers receiving a defective or incorrect replacement may raise a fresh complaint.",
      ],
    },
    {
      title: "12. Refund Against Returned Products",
      paragraphs: [
        "Once the returned product has been received and the eligible refund approved:",
      ],
      bullets: [
        "Refunds will ordinarily be initiated within 3–5 business days.",
        "Prepaid order refunds will generally be processed through the original payment method.",
        "Cash on Delivery refunds may be processed through verified bank account or UPI details.",
        "Additional processing time may be required by banks or payment service providers.",
        "Refunds will be calculated based on the actual amount paid by the customer.",
        "Applicable shipping charges will also be refunded where required due to seller-related issues or applicable law.",
      ],
      subsections: [
        {
          paragraphs: [
            "For further information, customers may refer to the OWEG Refund Policy.",
          ],
        },
      ],
    },
    {
      title: "13. Manufacturer Warranty",
      paragraphs: [
        "Certain products, particularly electrical appliances, electronics and kitchen appliances, may be covered under a manufacturer warranty.",
        "After the applicable return period, customers may contact the respective brand's authorized service centre for warranty-related assistance.",
        "OWEG may assist customers with warranty registration, service requests and coordination with the concerned manufacturer.",
        "Manufacturer warranty conditions do not limit the customer's statutory rights or applicable seller obligations.",
      ],
    },
    {
      title: "14. Offers, Combo Products & Free Gifts",
      paragraphs: [
        "For products purchased under promotional offers:",
      ],
      bullets: [
        "Customers may be required to return associated complimentary products or free gifts where reasonably necessary.",
        "Combo products may need to be returned together, depending on the nature of the offer and reported issue.",
        "Refunds will be calculated considering the actual purchase amount and applicable promotional discounts.",
        "Genuine claims concerning individual defective items will be assessed fairly.",
      ],
    },
    {
      title: "15. Fraudulent Return Requests",
      paragraphs: [
        "OWEG reserves the right to investigate suspected fraudulent activities, including:",
      ],
      bullets: [
        "Returning a different product.",
        "Intentionally damaging products.",
        "Submitting false claims or misleading evidence.",
        "Tampering with product serial numbers.",
        "Returning counterfeit products in place of original products.",
        "Deliberate misuse of the return facility.",
      ],
      subsections: [
        {
          paragraphs: ["Appropriate action may be taken where fraudulent activity is reasonably established.", "Genuine customer complaints will not be rejected solely because of previous legitimate return requests."],
        },
      ],
    },
    {
      title: "16. Delayed Delivery",
      paragraphs: ["Where an order is delivered beyond the stated delivery schedule, customers may request an appropriate remedy, including return or refund, in accordance with applicable law.", "Exceptions may apply where delays arise from legally recognized force majeure circumstances."],
    },
    {
      title: "17. Grievance Redressal",
      paragraphs: [
        "Customers who are dissatisfied with the resolution of their return or replacement request may escalate their complaint to the OWEG Grievance Officer.",
        "Email: owegonline@oweg.in",
        "Contact Number: +91 8797787877",
        "Complaints will be acknowledged within 48 hours and addressed within one month from the date of receipt, in accordance with applicable e-commerce regulations.",
      ],
    },
    {
      title: "18. Changes to the Return Policy",
      paragraphs: ["OWEG reserves the right to update this Return & Replacement Policy in accordance with business requirements and applicable laws.", "Any changes will be published on the website with the revised effective date and will not retrospectively remove customers' accrued rights."],
    },
    {
      title: "19. Customer Support",
      paragraphs: [
        "For any assistance regarding returns, replacements or product-related complaints, please contact us.",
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
            "Working Hours: 11:00 am to 6:00 pm Monday to Saturday.",
          ],
        },
      ],
    },
  ],
  footer: "Your satisfaction is our commitment. Thank you for shopping with OWEG.",
};
