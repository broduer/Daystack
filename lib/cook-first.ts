import { expiryLabel, parseIso } from "./dates";
import { daysUntilExpiry, stockedPantryItems } from "./pantry";
import type { Item } from "./types";

/** Food this close to its date decides which recipe comes first. */
export const COOK_FIRST_DAYS = 7;
export const COOK_FIRST_LIMIT = 3;

interface Ingredient {
  name: string;
  match: RegExp;
  /** Foods with the same word that are something else. */
  not?: RegExp;
}

const food = (name: string, match: RegExp, not?: RegExp): Ingredient => ({ name, match, not });
const EGGS = food("Eggs", /\beggs?\b/i, /noodle|chocolate/i);
const MILK = food("Milk", /\bmilk\b/i, /coconut|condensed|chocolate|powder/i);
const CHEESE = food("Cheese", /\b(cheese|cheddar|mozzarella|feta|parmesan)\b/i, /cream cheese|cheesecake/i);
const BREAD = food("Bread", /\b(bread|toast|bagels?|baguette|sourdough)\b/i, /crumbs/i);
const TORTILLA = food("Tortillas", /\b(tortillas?|wraps?)\b/i, /chips/i);
const CHICKEN = food("Chicken", /\b(chicken|turkey)\b/i, /stock|broth|soup|nugget/i);
const MINCE = food("Ground meat", /\b(beef|pork|mince|ground (beef|pork|turkey))\b/i, /stock|broth|jerky/i);
const FISH = food("Fish", /\b(fish|salmon|cod|tilapia|trout)\b/i, /sauce|fingers|sticks/i);
const RICE = food("Rice", /\brice\b/i, /vinegar|cakes?|noodle|milk/i);
const PASTA = food("Pasta", /\b(pasta|spaghetti|penne|macaroni|noodles?)\b/i, /sauce/i);
const TOMATO = food("Tomatoes", /\b(tomato(es)?|passata)\b/i, /ketchup|soup/i);
const GREENS = food("Greens", /\b(spinach|kale|lettuce|greens|salad|arugula)\b/i, /dressing/i);
const VEG = food("Vegetables", /\b(carrots?|broccoli|peppers?|zucchini|courgettes?|mushrooms?|cabbage|cauliflower|green beans|peas|celery)\b/i, /flakes|ground|black|peppercorn/i);
const ONION = food("Onion", /\b(onions?|shallots?|leeks?)\b/i, /powder|rings|soup/i);
const POTATO = food("Potatoes", /\b(potato(es)?)\b/i, /chips|crisps/i);
const BEANS = food("Beans", /\b(beans|lentils|chickpeas)\b/i, /green|coffee|vanilla|jelly/i);
const YOGURT = food("Yogurt", /\b(yogurt|yoghurt)\b/i);
const FRUIT = food("Fruit", /\b(bananas?|berries|strawberries|blueberries|raspberries|apples?|mangoe?s?|peach(es)?)\b/i, /juice|jam|sauce|cider|vinegar/i);
const OATS = food("Oats", /\b(oats|oatmeal|porridge)\b/i, /milk|cookies?/i);

const INGREDIENTS = [EGGS, MILK, CHEESE, BREAD, TORTILLA, CHICKEN, MINCE, FISH, RICE, PASTA, TOMATO, GREENS, VEG, ONION, POTATO, BEANS, YOGURT, FRUIT, OATS];

/** True when a shopping row already covers an ingredient, such as "Spinach" for "Greens". */
export function coversIngredient(title: string, ingredient: string): boolean {
  if (title.trim().toLowerCase() === ingredient.toLowerCase()) return true;
  const known = INGREDIENTS.find((entry) => entry.name === ingredient);
  return Boolean(known?.match.test(title) && !known.not?.test(title));
}

interface Recipe {
  title: string;
  minutes: number;
  needs: Ingredient[];
  steps: string;
}

/** Everything else a recipe uses is oil, salt, pepper, or water. */
const RECIPES: Recipe[] = [
  { title: "Spinach omelette", minutes: 10, needs: [EGGS, GREENS], steps: "Soften the greens in a little oil, pour in beaten eggs, and fold when just set." },
  { title: "Cheese omelette", minutes: 10, needs: [EGGS, CHEESE], steps: "Cook beaten eggs gently, add the cheese, and fold when just set." },
  { title: "French toast", minutes: 15, needs: [BREAD, EGGS, MILK], steps: "Soak the bread in beaten egg and milk, then fry until golden on both sides." },
  { title: "Egg fried rice", minutes: 15, needs: [RICE, EGGS, VEG], steps: "Fry the vegetables, add cooked rice, push it aside, scramble the eggs, and mix." },
  { title: "Chicken and rice pan", minutes: 30, needs: [CHICKEN, RICE, VEG], steps: "Brown the chicken, add the vegetables, rice, and water, then cover until the chicken is cooked through." },
  { title: "Chicken wraps", minutes: 20, needs: [CHICKEN, TORTILLA, GREENS], steps: "Cook the chicken through, slice it, and wrap it with the greens." },
  { title: "Roast chicken and potatoes", minutes: 45, needs: [CHICKEN, POTATO], steps: "Roast both with oil and salt at 200°C / 400°F until the chicken is cooked through." },
  { title: "Meat and tomato pasta", minutes: 30, needs: [MINCE, PASTA, TOMATO], steps: "Brown the meat well, simmer with the tomatoes, and stir in the cooked pasta." },
  { title: "Bean chili", minutes: 30, needs: [BEANS, TOMATO, ONION], steps: "Soften the onion, add the tomatoes and beans, and simmer until thick." },
  { title: "Tomato pasta", minutes: 20, needs: [PASTA, TOMATO], steps: "Cook the tomatoes down in oil and stir in the cooked pasta." },
  { title: "Baked fish and potatoes", minutes: 40, needs: [FISH, POTATO], steps: "Start sliced potatoes at 200°C / 400°F and add the fish for the last 15 minutes, until it flakes." },
  { title: "Fish with rice and greens", minutes: 20, needs: [FISH, RICE, GREENS], steps: "Fry the fish until it flakes and serve it on rice with the greens." },
  { title: "Vegetable soup", minutes: 30, needs: [VEG, ONION, POTATO], steps: "Chop everything, cover with water, simmer until soft, and blend or leave chunky." },
  { title: "Roast vegetables on rice", minutes: 30, needs: [VEG, RICE], steps: "Roast the vegetables at 220°C / 425°F until brown at the edges and serve them on rice." },
  { title: "Grilled cheese and tomato", minutes: 10, needs: [BREAD, CHEESE, TOMATO], steps: "Fill the bread, then fry it on both sides until the cheese melts." },
  { title: "Fruit and yogurt bowl", minutes: 5, needs: [YOGURT, FRUIT], steps: "Slice the fruit over the yogurt." },
  { title: "Fruit porridge", minutes: 10, needs: [OATS, MILK, FRUIT], steps: "Simmer the oats in the milk and top them with the fruit." },
  { title: "Creamy potato soup", minutes: 30, needs: [POTATO, MILK, ONION], steps: "Simmer the potatoes and onion in water until soft, add the milk, and mash or blend." },
];

export interface CookFirstIdea {
  title: string;
  minutes: number;
  steps: string;
  /** Food you have, soonest date first. */
  uses: { title: string; expires: string | null }[];
  missing: string[];
}

/** Simple recipes, starting with the food that expires soonest. Expired food is never used. */
export function buildCookFirst(items: Item[], now: Date): CookFirstIdea[] {
  // Already sorted by expiry date, so the first match is the one to use up.
  const stocked = stockedPantryItems(items, now).filter((item) => (daysUntilExpiry(item, now) ?? 0) >= 0);
  const ranked = RECIPES.flatMap((recipe) => {
    const used: Item[] = [];
    const missing: string[] = [];
    for (const need of recipe.needs) {
      const match = stocked.find((item) => !used.includes(item) && need.match.test(item.title) && !need.not?.test(item.title));
      if (match) used.push(match);
      else missing.push(need.name);
    }
    const days = used.map((item) => daysUntilExpiry(item, now)).filter((day) => day !== null && day <= COOK_FIRST_DAYS) as number[];
    // One thing to buy is fine. More is a new meal, not a way to use this food.
    if (days.length === 0 || missing.length > 1) return [];
    return [{ recipe, used, missing, first: Math.min(...days), soon: days.length }];
  });
  ranked.sort((a, b) =>
    a.first - b.first || a.missing.length - b.missing.length || b.soon - a.soon || a.recipe.minutes - b.recipe.minutes || a.recipe.title.localeCompare(b.recipe.title));
  return ranked.slice(0, COOK_FIRST_LIMIT).map(({ recipe, used, missing }) => ({
    title: recipe.title,
    minutes: recipe.minutes,
    steps: recipe.steps,
    uses: [...used]
      .sort((a, b) => (daysUntilExpiry(a, now) ?? Infinity) - (daysUntilExpiry(b, now) ?? Infinity))
      .map((item) => {
        const days = daysUntilExpiry(item, now);
        return { title: item.title, expires: days !== null && days <= COOK_FIRST_DAYS ? expiryLabel(parseIso(item.expiresAt)!, now) : null };
      }),
    missing,
  }));
}
