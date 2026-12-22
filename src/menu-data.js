'use strict';

// Seed menu: a sample Manipal-style restaurant menu.
// Portion descriptions are the point of the product: customers see exactly
// what arrives (e.g. "3 pieces of chicken + 1 boiled egg") before ordering.
// Admin can add/edit/sold-out dishes at runtime from the dashboard; edits
// persist in data/db.json and survive restarts.

module.exports = [
  { id: 'chicken-biryani', name: 'Chicken Biryani', category: 'Biryani & Rice', price: 249, veg: false, spice: 'Medium', prepMins: 20,
    description: '3 pieces of chicken + 1 boiled egg, layered basmati, mirchi ka salan and raita on the side.', soldOut: false },
  { id: 'veg-biryani', name: 'Veg Biryani', category: 'Biryani & Rice', price: 179, veg: true, spice: 'Medium', prepMins: 15,
    description: 'Seasonal vegetables and paneer cubes in layered basmati, served with raita and salan.', soldOut: false },
  { id: 'egg-fried-rice', name: 'Egg Fried Rice', category: 'Biryani & Rice', price: 149, veg: false, spice: 'Mild', prepMins: 12,
    description: 'Wok-tossed rice with 2 scrambled eggs, spring onion and burnt garlic.', soldOut: false },
  { id: 'gobi-manchurian', name: 'Gobi Manchurian', category: 'Starters', price: 149, veg: true, spice: 'Medium', prepMins: 12,
    description: '12–14 crispy cauliflower florets tossed in garlic-soy manchurian sauce. Serves 1–2.', soldOut: false },
  { id: 'chicken-65', name: 'Chicken 65', category: 'Starters', price: 219, veg: false, spice: 'Hot', prepMins: 15,
    description: '8 boneless chicken pieces, curry leaves, red chillies and a squeeze of lemon.', soldOut: false },
  { id: 'paneer-tikka', name: 'Paneer Tikka', category: 'Starters', price: 229, veg: true, spice: 'Medium', prepMins: 15,
    description: '6 char-grilled paneer cubes with capsicum and onion, mint chutney alongside.', soldOut: false },
  { id: 'butter-chicken', name: 'Butter Chicken', category: 'Main Course', price: 289, veg: false, spice: 'Mild', prepMins: 18,
    description: '6 tandoori chicken pieces in tomato-butter makhani gravy. Best with 2 butter naans.', soldOut: false },
  { id: 'dal-tadka', name: 'Dal Tadka', category: 'Main Course', price: 169, veg: true, spice: 'Mild', prepMins: 12,
    description: 'Yellow dal with ghee-garlic tadka, serves 2 with rice or roti.', soldOut: false },
  { id: 'masala-dosa', name: 'Masala Dosa', category: 'South Indian', price: 99, veg: true, spice: 'Mild', prepMins: 10,
    description: 'Crisp dosa with spiced potato filling, coconut chutney and sambar.', soldOut: false },
  { id: 'chicken-ghee-roast', name: 'Chicken Ghee Roast', category: 'South Indian', price: 279, veg: false, spice: 'Hot', prepMins: 20,
    description: 'Coastal Mangalorean style: 5 chicken pieces roasted in ghee and Byadgi chilli masala.', soldOut: false },
  { id: 'butter-naan', name: 'Butter Naan', category: 'Breads', price: 49, veg: true, spice: 'None', prepMins: 5,
    description: '1 tandoor naan brushed with butter, cut into 2 halves.', soldOut: false },
  { id: 'cold-coffee', name: 'Cold Coffee', category: 'Beverages', price: 119, veg: true, spice: 'None', prepMins: 5,
    description: '350 ml blended cold coffee with vanilla ice cream, no whipped cream.', soldOut: false },
];
