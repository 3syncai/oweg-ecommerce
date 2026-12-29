import type { PolicyDocument } from "./types";

export const shippingPolicy: PolicyDocument = {
  badge: "Shipping Policy",
  title: "Shipping & Delivery Policy",
  intro: [
    "At OWEG, we are committed to providing a reliable, secure and convenient shopping experience. We work with multiple logistics partners and authorized sellers to ensure that your orders are delivered safely and efficiently.",
  ],
  sections: [
    {
      title: "1. Shipping Coverage",
      paragraphs: [
        "OWEG offers shipping services across India, subject to product availability and PIN code serviceability.",
        "Delivery is available at serviceable residential and commercial addresses.",
        "Shipping availability may vary depending on the product, seller, warehouse location and logistics partner.",
        "Customers can check delivery serviceability by entering their PIN code on the website, wherever available.",
        "International shipping is currently not available.",
      ],
    },
    {
      title: "2. Order Processing & Dispatch",
      paragraphs: [
        "Orders are generally processed and dispatched within 1–3 business days after successful order confirmation.",
        "Prepaid orders are processed after successful payment verification.",
        "Cash on Delivery orders may require additional verification.",
        "Products requiring special packaging, procurement or handling may take additional processing time.",
        "Orders placed on Sundays or public holidays may be processed on the next working day.",
        "Customers will be notified once their orders are dispatched.",
      ],
    },
    {
      title: "3. Estimated Delivery Timelines",
      table: {
        headers: ["Delivery Location", "Estimated Delivery After Dispatch"],
        rows: [
          ["Local Delivery", "1–3 Business Days"],
          ["Metro Cities", "2–5 Business Days"],
          ["Tier 2 & Tier 3 Cities", "3–7 Business Days"],
          ["Remote & Rural Locations", "5–10 Business Days"],
          ["Heavy & Bulky Products", "5–12 Business Days"],
          ["North-East & Remote Regions", "7–15 Business Days"],
        ],
      },
      subsections: [
        {
          paragraphs: ["Delivery timelines are indicative and may vary depending on courier serviceability, product availability, weather conditions and other operational circumstances.", "The estimated delivery date communicated at the time of purchase should be referred to for individual orders."],
        },
      ],
    },
    {
      title: "4. Shipping Charges",
      paragraphs: [
        "Shipping charges may be calculated based on:",
      ],
      bullets: [
        "Product weight and dimensions.",
        "Delivery PIN code.",
        "Order value.",
        "Product category.",
        "Seller or warehouse location.",
        "Selected delivery method.",
        "Applicable promotional offers.",
      ],
      subsections: [
        {
          paragraphs: ["All applicable shipping charges will be displayed before order confirmation.", "No undisclosed shipping charges will be imposed after the order has been confirmed."],
        },
      ],
    },
    {
      title: "5. Free Shipping",
      paragraphs: [
        "OWEG may offer free shipping on selected products, categories, order values or promotional campaigns.",
        "Free shipping is subject to applicable offer conditions.",
        "Certain heavy, bulky or oversized products may attract additional shipping charges disclosed before checkout.",
        "Free shipping availability may vary depending on the delivery location.",
      ],
    },
    {
      title: "6. Logistics & Courier Partners",
      paragraphs: ["OWEG works with multiple logistics and courier service providers to facilitate nationwide deliveries.", "The logistics partner may be selected based on:"],
      bullets: [
        "Delivery location.",
        "Product weight and dimensions.",
        "Courier serviceability.",
        "Estimated delivery speed.",
        "Shipment handling requirements.",
        "Operational availability.",
      ],
      subsections: [
        {
          paragraphs: [
            "OWEG reserves the right to select or change the logistics partner to facilitate efficient delivery.",
          ],
        },
      ],
    },
    {
      title: "7. Order Tracking",
      paragraphs: [
        "Once an order has been dispatched, customers may receive shipment tracking details through:",
      ],
      bullets: [
        "Email.",
        "SMS.",
        "WhatsApp.",
        "OWEG website.",
        "OWEG mobile application.",
      ],
      subsections: [
        {
          paragraphs: ["Customers can track their shipments through the My Orders section or the tracking link provided.", "Tracking information may take up to 24–48 hours to reflect after dispatch."],
        },
      ],
    },
    {
      title: "8. Multiple Shipments",
      paragraphs: [
        "Orders containing multiple products may be dispatched separately from different warehouses, sellers or fulfilment centres.",
        "Each shipment may have a separate tracking number.",
        "Products may be delivered on different dates.",
        "Customers will not be charged additional shipping fees solely because OWEG has split a confirmed order into multiple shipments.",
      ],
    },
    {
      title: "9. Cash on Delivery (COD)",
      paragraphs: [
        "Cash on Delivery is available for eligible products and serviceable PIN codes.",
        "COD availability depends on the delivery location, product category and order value.",
        "Additional COD charges, if applicable, will be displayed during checkout.",
        "Customers must ensure their availability and arrange payment at the time of delivery.",
        "OWEG may restrict COD facilities in cases of repeated unjustified delivery refusals, fraudulent orders or misuse.",
      ],
    },
    {
      title: "10. Shipping Address & Customer Responsibility",
      paragraphs: [
        "Customers must provide accurate and complete shipping information, including:",
      ],
      bullets: [
        "Full name.",
        "House, flat or office number.",
        "Building or society name.",
        "Street and locality.",
        "Nearby landmark, wherever applicable.",
        "City and state.",
        "Correct PIN code.",
        "Valid mobile number.",
      ],
      subsections: [
        {
          paragraphs: ["OWEG shall make reasonable efforts to contact customers where incomplete or incorrect address details prevent delivery.", "Customers should immediately contact customer support if they identify an error in their shipping address."],
        },
      ],
    },
    {
      title: "11. Change of Delivery Address",
      paragraphs: [
        "Requests to modify the delivery address may be accepted before the order is dispatched, subject to verification and serviceability.",
        "Once an order has been dispatched, changes to the shipping address may not be possible.",
        "Customers may contact OWEG Customer Support for available assistance.",
      ],
    },
    {
      title: "12. Delivery Attempts",
      paragraphs: ["Courier partners may make multiple delivery attempts depending on their operational policies.", "Delivery may be unsuccessful due to:"],
      bullets: [
        "Customer unavailable at the delivery address.",
        "Incorrect or incomplete address.",
        "Customer unreachable by telephone.",
        "Premises closed.",
        "Payment unavailable for COD orders.",
        "Customer refusal to accept the shipment.",
        "Restricted access to the delivery location.",
      ],
      subsections: [
        {
          paragraphs: [
            "Customers are advised to remain available and respond to delivery-related communications.",
          ],
        },
      ],
    },
    {
      title: "13. Return to Origin (RTO)",
      paragraphs: [
        "If a shipment cannot be successfully delivered after the applicable delivery attempts, it may be returned to the originating warehouse or seller.",
        "This process is known as Return to Origin (RTO).",
        "Customers will be informed about the shipment status wherever reasonably possible.",
        "Eligible prepaid refunds will be processed in accordance with the OWEG Refund Policy.",
        "Reshipment may be arranged subject to product availability and delivery serviceability.",
        "Any applicable reshipment charges arising from customer-related delivery failures will be communicated before reshipment.",
        "Customers will not be charged additional reshipment fees for delivery failures attributable to OWEG, the seller or its logistics partner.",
      ],
    },
    {
      title: "14. Unserviceable PIN Codes",
      paragraphs: ["In certain circumstances, an order may be accepted but subsequently identified as unserviceable by the logistics partner.", "In such cases:"],
      bullets: [
        "OWEG may attempt to arrange delivery through an alternative logistics partner.",
        "Customers may be contacted for an alternative delivery address.",
        "If delivery cannot be arranged, the order may be cancelled.",
        "The full amount collected for the affected prepaid order will be refunded in accordance with the Refund Policy.",
      ],
    },
    {
      title: "15. Delayed Shipments",
      paragraphs: [
        "Delivery may be delayed due to circumstances including:",
      ],
      bullets: [
        "Heavy rainfall and adverse weather conditions.",
        "Natural disasters.",
        "Transportation disruptions.",
        "Public holidays and festivals.",
        "Government restrictions.",
        "High order volumes.",
        "Operational delays at courier hubs.",
        "Remote delivery locations.",
        "Unforeseen technical issues.",
      ],
      subsections: [
        {
          paragraphs: [
            "OWEG will make reasonable efforts to coordinate with logistics partners and minimize delivery delays.",
            "Customers may contact customer support for shipment updates and appropriate resolutions.",
            "Nothing in this section restricts applicable consumer rights concerning delayed or undelivered orders.",
          ],
        },
      ],
    },
    {
      title: "16. Damaged or Tampered Shipments",
      paragraphs: ["Customers are advised to inspect the external packaging at the time of delivery.", "If the package appears visibly damaged, opened or tampered with, customers should:"],
      bullets: [
        "Take photographs of the package, wherever possible.",
        "Inform the delivery representative.",
        "Contact OWEG Customer Support.",
        "Retain the packaging and shipping label for verification.",
      ],
      subsections: [
        {
          paragraphs: [
            "Customers are encouraged to record an unboxing video for high-value or fragile products.",
            "The absence of an unboxing video will not automatically invalidate a genuine claim.",
            "Damaged, defective or incorrect products will be handled in accordance with the OWEG Return & Replacement Policy.",
          ],
        },
      ],
    },
    {
      title: "17. Delivered but Not Received",
      paragraphs: ["If an order is marked as delivered but has not been received, customers should report the issue to OWEG Customer Support as soon as reasonably possible, preferably within 48 hours.", "OWEG may investigate the matter with the concerned logistics partner, including verification of:"],
      bullets: [
        "Proof of delivery.",
        "Delivery confirmation.",
        "Delivery address.",
        "Recipient acknowledgment.",
        "Delivery OTP verification, wherever applicable.",
      ],
      subsections: [
        {
          paragraphs: [
            "An appropriate resolution will be provided based on the investigation and applicable consumer protection laws.",
          ],
        },
      ],
    },
    {
      title: "18. Heavy, Bulky & Fragile Products",
      paragraphs: [
        "Certain products may require special shipping arrangements, including:",
      ],
      bullets: [
        "Large home appliances.",
        "Air coolers.",
        "Ceiling and table fans.",
        "Gas stoves.",
        "Large cookware sets.",
        "Glass and fragile products.",
        "Oversized products.",
      ],
      subsections: [
        {
          paragraphs: ["Such products may have different delivery timelines, handling requirements and shipping charges.", "Doorstep or floor-level delivery may depend on product size, building accessibility and logistics partner capabilities. Any known material delivery restrictions should be communicated before purchase."],
        },
      ],
    },
    {
      title: "19. Installation & Demonstration",
      paragraphs: [
        "Product installation and demonstration services are separate from standard shipping services unless expressly included in the product listing.",
        "Installation may be provided by the respective manufacturer or authorized service partner.",
        "Additional installation charges may apply where disclosed.",
        "Customers should refer to the product-specific installation and warranty conditions.",
        "Customers may contact OWEG for assistance in coordinating applicable installation services.",
      ],
    },
    {
      title: "20. Shipment Safety & Packaging",
      paragraphs: [
        "OWEG and its sellers make reasonable efforts to ensure that products are securely packed to minimize damage during transportation.",
        "Packaging may vary depending on the product category, manufacturer and fulfilment location.",
        "Customers are encouraged to retain original packaging until they have inspected the product and confirmed its condition.",
      ],
    },
    {
      title: "21. Delivery OTP & Security",
      paragraphs: ["Certain shipments may require OTP verification at the time of delivery.", "Customers should:"],
      bullets: [
        "Share the delivery OTP only with the authorized delivery representative at the time of receiving the shipment.",
        "Verify the shipment before confirming delivery, wherever permitted.",
        "Never share banking OTPs, UPI PINs, account passwords or confidential payment credentials with delivery representatives.",
      ],
      subsections: [
        {
          paragraphs: [
            "OWEG will never request confidential banking credentials for order delivery.",
          ],
        },
      ],
    },
    {
      title: "22. Order Cancellation During Transit",
      paragraphs: [
        "Once an order has been dispatched, immediate cancellation may not be operationally possible.",
        "Customers may contact OWEG Customer Support to request cancellation or shipment interception, wherever available.",
        "Applicable refunds and cancellation requests will be handled in accordance with the OWEG Cancellation and Refund Policies and applicable law.",
      ],
    },
    {
      title: "23. Third-Party Sellers & Vendor Shipments",
      paragraphs: [
        "Products listed on OWEG may be dispatched directly by authorized sellers, vendors, distributors or fulfilment partners.",
        "Shipping timelines may vary depending on the respective seller's location and product availability.",
        "OWEG will facilitate shipment tracking, customer support and complaint resolution in accordance with its applicable legal obligations.",
      ],
    },
    {
      title: "24. Force Majeure",
      paragraphs: ["Shipping and delivery services may be affected by circumstances beyond reasonable control, including natural disasters, government restrictions, strikes, transportation disruptions and public emergencies.", "OWEG will make reasonable efforts to minimize inconvenience and provide appropriate resolutions in accordance with applicable law."],
    },
    {
      title: "25. Grievance Redressal",
      paragraphs: [
        "Customers who are dissatisfied with a shipping or delivery-related resolution may escalate their complaint to the designated Grievance Officer.",
        "Email: owegonline@oweg.in",
        "Contact Number: +91 8797787877",
        "Complaints will be acknowledged within 48 hours and addressed within one month from the date of receipt, in accordance with applicable e-commerce regulations.",
      ],
    },
    {
      title: "26. Changes to Shipping Policy",
      paragraphs: [
        "OWEG reserves the right to update this Shipping & Delivery Policy in accordance with operational requirements, logistics arrangements and applicable laws.",
        "Updated policies will be published on the website with the revised effective date.",
        "Changes will not retrospectively remove customers' accrued rights or remedies.",
      ],
    },
    {
      title: "27. Contact Us",
      paragraphs: [
        "For shipping-related queries, order tracking, delivery assistance or complaints, please contact:",
      ],
      subsections: [
        {
          title: "OWEG",
          paragraphs: [
            "Owned and Operated by:",
            "Ascent Retechno India Private Limited",
            "Website: https://www.oweg.in",
            "Email: owegonline@oweg.in",
            "Customer Care:  +91 8797787877",
            "Working Hours: 11:00 am to 6:00 pm Monday to Saturday.",
          ],
        },
      ],
    },
  ],
  footer: "Thank you for shopping with OWEG. We look forward to delivering your orders safely and efficiently.",
};
