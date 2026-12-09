# invoice

Tiny invoice calculator. Amounts are integer cents internally.

    npm test
    node bin/invoice.js order.json

Discount codes (order.json "discountCode", case-insensitive): SAVE10 is 10% off the subtotal, FLAT5 is $5.00 off a subtotal of at least $20.00.
