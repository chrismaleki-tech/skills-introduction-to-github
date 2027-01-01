// Marin is a woman's voice. Cedar is a man's voice. A prospect named Jessica
// should not be played by Cedar. Names we cannot place keep a stable pick.

export const WOMAN_VOICE = "marin";
export const MAN_VOICE = "cedar";

const WOMAN_NAMES = new Set(
  split(
    "jessica sarah emily rachel lauren megan amanda nicole stephanie jennifer michelle lisa angela patricia maria sofia elena priya aisha hannah olivia emma grace chloe natalie samantha brittany katherine catherine rebecca laura anna julia victoria alexandra gabrielle danielle vanessa monica tiffany crystal heather amber brooke courtney lindsay kayla brianna jasmine aaliyah imani nia amara zuri fatima leila yasmin amira hana yuki sakura ananya neha pooja anjali deepa kavita sunita lakshmi camila valentina isabella lucia mariana gabriela daniela fernanda renata beatriz carmen rosa ana luisa ingrid freya astrid sophie claire elise celine amelie chantal monique nadine simone genevieve bridget fiona maeve sinead ciara aisling orla saoirse greta heidi anja lena klara petra marta olga natasha svetlana irina oksana daria anya polina keisha latoya tamika shanice kenya desiree tanisha kimberly elizabeth linda susan barbara nancy karen betty helen sandra donna carol ruth sharon laura kimberly deborah amy rebecca kathleen pamela martha debra carolyn christine marie janet frances joyce diane julie theresa doris gloria jean cheryl mildred joan ashley judith janice kelly judy christina kathy beverly denise tammy irene jane lori marilyn kathryn louise anne jacqueline wanda bonnie phyllis norma paula diana annie lillian robin peggy gladys rita dawn connie florence tracy edna wendy edith kim sherry sylvia thelma sheila ethel ellen elaine marjorie carrie esther pauline juanita anita rhonda april stacy ida vivian roberta holly katie kristen alma sue elsie beth jeanne vicki carla tara rosemary eileen terri lucy tonya stacey wilma gina kristin charlene bessie melinda pearl arlene maureen colleen tamara joy georgia constance lillie claudia marcia tanya nellie minnie marlene glenda viola marian dora maxine irma mabel marsha myrtle christy deanna hilda gwendolyn jennie nora margie nina cassandra leah penny kay priscilla nichole carole billie dianne tracey meghan sonia kristina molly candace tasha kelsey jody adriana paulina catalina alejandra lourdes consuelo esperanza soledad pilar meredith chelsea shelby addison brooklyn genesis maya madelyn adeline ariana eliana peyton gianna delilah isla rylee liliana jade hadley kylie emersyn margaret allison aubrey arianna peyton melanie isabelle julia nova clara madeline brielle josephine ivy harper evelyn abigail mia charlotte amelia scarlett penelope layla lillian nora zoey lily eleanor luna savannah leah zoe stella hazel ellie paisley audrey violet bella aurora caroline alice sadie hailey eva emilia autumn piper ruby serenity willow everly cora kaylee lydia madison sofia ella renee aisha",
  ),
);

const MAN_NAMES = new Set(
  split(
    "james john robert michael william david richard joseph thomas charles christopher daniel matthew anthony mark donald steven paul andrew joshua kenneth kevin brian george timothy ronald edward jason jeffrey ryan jacob gary nicholas eric jonathan stephen larry justin scott brandon benjamin samuel raymond gregory frank alexander patrick jack dennis jerry tyler aaron jose adam nathan henry douglas zachary peter kyle noah ethan jeremy walter christian keith roger austin sean gerald carl harold dylan arthur lawrence jesse bryan billy joe logan albert juan wayne elijah randy roy vincent ralph eugene russell bobby mason philip louis harry martin craig theodore earl danny tony luis mike johnny marcus victor tom caleb liam oliver lucas mason jackson levi sebastian mateo owen theodore aiden wyatt luke asher carter julian grayson leo jayden gabriel isaac lincoln hudson ezra jaxon maverick josiah isaiah elias nathan miles elliot nolan colton luca landon hunter santiago axel easton cooper jeremiah roman connor jameson greyson ian carson jaxson leonardo dominic everett brooks xavier wesley ivan silas weston micah harrison declan emmett beau damian cole diego javier ricardo fernando alejandro pedro raul sergio oscar marco antonio francisco manuel roberto eduardo pablo hector ramon armando cesar alfredo enrique gerardo arturo salvador guillermo andre malik darius malcolm terrence jamal deandre lamar marquis tyrone reginald clarence leon warren clifton leroy dwayne darryl marvin luther willis byron cedric terrance roosevelt booker elmer clifford lloyd homer chester herbert herman vernon lester duane glenn dale ross brett darren darrell kirk clayton shane travis dustin corey cody chad brent derek jared shawn todd troy clinton clint neal neil stuart gordon wallace francis omar hassan ali mohammed ahmed yusuf ibrahim karim tariq kenji hiroshi wei jin raj arjun vikram rohan amit sanjay rahul suresh paolo giovanni alessandro matteo francesco pierre jacques henri antoine olivier sebastien henrik lars nils sven anders erik bjorn hans klaus wolfgang dieter franz ivan dmitri sergei alexei nikolai pavel andrei boris vladimir kwame kofi jabari tendai chidi emeka tunde olumide connor declan cian oisin padraig niall finn callum hamish alistair graham duncan ewan carlos miguel luis",
  ),
);

const listedAsBoth = [...WOMAN_NAMES].filter((name) => MAN_NAMES.has(name));
if (listedAsBoth.length) throw new Error(`Name is listed as both a woman and a man: ${listedAsBoth.join(", ")}`);

function split(names: string): string[] {
  return names.split(/\s+/).filter(Boolean);
}

function givenName(fullName: string): string {
  const titles = new Set(["dr", "mr", "mrs", "ms", "miss", "prof", "sir"]);
  const parts = fullName
    .trim()
    .split(/\s+/)
    .map((part) => part.replace(/[^a-zA-Z'-]/g, ""))
    .filter(Boolean);
  const first = parts.find((part) => !titles.has(part.toLowerCase())) ?? "";
  return first.toLowerCase();
}

export function prospectVoiceGender(name: string): "woman" | "man" | "unknown" {
  const first = givenName(name);
  if (!first) return "unknown";
  const woman = WOMAN_NAMES.has(first);
  const man = MAN_NAMES.has(first);
  if (woman && man) return "unknown";
  if (woman) return "woman";
  if (man) return "man";
  return "unknown";
}

export function voiceMatchingName(name: string, company = ""): string {
  const gender = prospectVoiceGender(name);
  if (gender === "woman") return WOMAN_VOICE;
  if (gender === "man") return MAN_VOICE;
  let hash = 0;
  for (const ch of `${name}|${company}`) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  return hash % 2 === 0 ? WOMAN_VOICE : MAN_VOICE;
}
