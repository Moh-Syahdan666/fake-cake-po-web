# Souffle design implementation


The JSON and screenshots are the design reference. Original Figma vectors provide the logo, hero pancake, basket, Instagram and WhatsApp marks. The original bakery background was exported from node 14:3855; the background layer alone is retained in bakery-stage.svg, with its embedded bitmap compressed as WebP. Dynamic cake and ingredient artwork uses the existing local rakit assets. No full-screen screenshot is used as a page background.

Customer pages use scoped warm cream styling: PO open/closed, package selection, individual cake customization, shipping, payment and receipt. Layout follows the mobile 412px frames and remains centered on larger screens. Controls retain 44px touch targets; long live content scrolls rather than being clipped to the Figma frame. Menu names, prices, quantities, dates, delivery options, stock and payment details remain driven by existing application settings.

The closed-PO reminder opens a WhatsApp request for the next schedule; it does not imply automatic notification registration. Three review categories and explicit example-review labels are retained. Successful checkout continues to show the unique server receipt and WhatsApp confirmation, with session recovery and idempotent retry unchanged.


