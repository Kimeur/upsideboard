// Unit checks for the free tools logic. Run: node scripts/aso.test.mjs (Node 24 strips the TS types).
import { buildKeywords, checkName, findLeaks, byteCount, leadTerm, singular } from "../src/site/tools/aso.ts";
import assert from "node:assert";
assert.equal(singular("habits"),"habit"); assert.equal(singular("diaries"),"diary"); assert.equal(singular("boxes"),"box"); assert.equal(singular("glass"),"glass");
assert.equal(leadTerm("Habit Tracker: Brand"),"Habit Tracker"); assert.equal(leadTerm("Habit Tracker - Brand"),"Habit Tracker"); assert.equal(leadTerm("Brand"),null);
const k = buildKeywords("streak, habits, habit tracker, app, routine planner, routine, café,"+"x".repeat(0), "Habit Tracker: Brand", "Daily routine", true);
assert.ok(!k.field.includes(" ")); assert.ok(k.bytes<=100); assert.ok(!k.used.includes("habits")); assert.ok(!k.used.includes("app")); assert.ok(!k.used.includes("routine"));
const long = buildKeywords(Array.from({length:40},(_,i)=>"keyword"+i).join(","),"","",true); assert.ok(long.bytes<=100 && long.left.length>0); 
assert.equal(byteCount("café"),5);
const iss = checkName("A".repeat(31),"Habit tracker","");
assert.ok(iss.some(i=>i.level==="bad"));
const L = findLeaks([{name:"A",impressions:1000,pageViews:80,downloads:40,trials:4,paid:2,hasTrial:true},{name:"B",impressions:1000,pageViews:20,downloads:10,trials:1,paid:0,hasTrial:true},{name:"C",impressions:1000,pageViews:81,downloads:40,trials:4,paid:1,hasTrial:true}]);
assert.equal(L[0].app,"B"); assert.equal(L[0].step,"open");
assert.equal(findLeaks([{name:"A",impressions:100,pageViews:10,downloads:5,trials:1,paid:1,hasTrial:true}]).length,0);
console.log("ok");
// A free app (no trials, no paid) is never flagged on the trial or paid steps.
const F = findLeaks([{name:"Free",impressions:1000,pageViews:80,downloads:40,trials:0,paid:0,hasTrial:false},{name:"P1",impressions:1000,pageViews:80,downloads:40,trials:8,paid:2,hasTrial:true},{name:"P2",impressions:1000,pageViews:80,downloads:40,trials:6,paid:2,hasTrial:true}]);
assert.ok(!F.some((l) => l.app === "Free"));
console.log("ok, free apps");
// A paywalled app with downloads but no trial started is flagged (the Strike Window case).
const Z = findLeaks([{name:"Z",impressions:1000,pageViews:80,downloads:40,trials:0,paid:0,hasTrial:true},{name:"P1",impressions:1000,pageViews:80,downloads:40,trials:8,paid:2,hasTrial:true},{name:"P2",impressions:1000,pageViews:80,downloads:40,trials:6,paid:2,hasTrial:true}]);
assert.ok(Z.some((l) => l.app === "Z" && l.step === "trial"));
console.log("ok, zero trials flagged");
// Keywords of two characters or fewer are dropped (App Store Connect: "each greater than two characters").
assert.ok(!buildKeywords("ai,tv app,yoga", "", "", false).used.includes("ai"));
console.log("ok, short keywords");
