//! One controller per car: how a team of cars is loaded from a single spec string.

use crate::load_bot;
use anyhow::{Context as _, Result, ensure};
use rocket_bench_protocol::{BotController, BotFault, BotObservation, BotStepOutput, MatchMeta};
use std::path::Path;

/// A controller under another name.
pub struct NamedBot {
    pub id: String,
    pub inner: Box<dyn BotController>,
}

impl BotController for NamedBot {
    fn id(&self) -> &str {
        &self.id
    }
    fn runtime_kind(&self) -> &str {
        self.inner.runtime_kind()
    }
    fn reset(&mut self, meta: &MatchMeta) -> Result<(), BotFault> {
        self.inner.reset(meta)
    }
    fn step(&mut self, obs: &BotObservation) -> Result<BotStepOutput, BotFault> {
        self.inner.step(obs)
    }
}

/// Load the controller of car `car` (from 0) in a team of `team_size`. `spec` is one of:
/// - anything [`load_bot`] takes: every car runs its own copy;
/// - a folder: the first car runs `car1.js`, the second `car2.js` and so on, and a car without a file of its own `bot.js`;
/// - `a.js,b.js,native:aerial`: one controller per car, in this order.
pub fn load_car(spec: &str, car: usize, team_size: usize) -> Result<Box<dyn BotController>> {
    let path = Path::new(spec);
    if path.is_dir() {
        let own = format!("car{}.js", car + 1);
        let file = if path.join(&own).exists() { own.as_str() } else { "bot.js" };
        ensure!(path.join(file).exists(), "no controller for car {}: neither {own} nor bot.js in {spec}", car + 1);
        // `canonicalize`, because "." has no name.
        let folder = path.canonicalize().with_context(|| format!("Reading {spec}"))?;
        let squad = folder.file_name().map_or("squad".into(), |n| n.to_string_lossy());
        let inner = load_bot(&format!("js:{}", path.join(file).display()))?;
        return Ok(Box::new(NamedBot { id: format!("js:{squad}/{}", file.trim_end_matches(".js")), inner }));
    }
    if !spec.contains(',') || path.exists() {
        return load_bot(spec);
    }
    let cars: Vec<&str> = spec.split(',').map(str::trim).collect();
    ensure!(cars.len() == team_size, "`{spec}` names {} controllers for a team of {team_size}", cars.len());
    let inner = load_bot(cars[car])?;
    // Two files may both be called bot.js. The second gets a number, so that a replay can tell them apart.
    let first = cars.iter().position(|c| *c == cars[car]).unwrap_or(car);
    let stem = |c: &str| Path::new(c).file_stem().map(|s| s.to_os_string());
    let mut others: Vec<&str> = cars[..first].iter().copied().filter(|c| stem(c) == stem(cars[car])).collect();
    others.sort_unstable();
    others.dedup();
    if others.is_empty() {
        return Ok(inner);
    }
    Ok(Box::new(NamedBot { id: format!("{}#{}", inner.id(), others.len() + 1), inner }))
}

/// Load a controller for every car of a team, each in a sandbox of its own. See [`load_car`].
pub fn load_squad(spec: &str, team_size: usize) -> Result<Vec<Box<dyn BotController>>> {
    (0..team_size).map(|car| load_car(spec, car, team_size)).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    /// A folder below the system's temporary one, removed at the end of the test.
    struct Folder(PathBuf);

    impl Folder {
        fn new(name: &str, files: &[&str]) -> Self {
            let dir = std::env::temp_dir().join(format!("rb-squad-{}", std::process::id())).join(name);
            for file in files {
                let path = dir.join(file);
                std::fs::create_dir_all(path.parent().unwrap()).unwrap();
                std::fs::write(path, "var RocketBotModule = { bot: { step() { return {}; } } };").unwrap();
            }
            Self(dir)
        }
        fn at(&self, file: &str) -> String {
            self.0.join(file).display().to_string()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn ids(spec: &str) -> Vec<String> {
        load_squad(spec, 3).unwrap().iter().map(|b| b.id().to_string()).collect()
    }

    fn error(spec: &str, team_size: usize) -> String {
        load_squad(spec, team_size).err().expect("must not load").to_string()
    }

    #[test]
    fn one_file_drives_every_car() {
        let dir = Folder::new("single", &["bot.js"]);
        assert_eq!(ids(&dir.at("bot.js")), ["js:bot"; 3]);
        assert_eq!(ids("native:aerial"), ["native:aerial"; 3]);
    }

    #[test]
    fn a_folder_has_one_file_per_car_and_bot_js_for_the_rest() {
        assert_eq!(ids(&Folder::new("plain", &["bot.js"]).at("")), ["js:plain/bot"; 3]);
        let three = Folder::new("three", &["car1.js", "car2.js", "car3.js"]);
        assert_eq!(ids(&three.at("")), ["js:three/car1", "js:three/car2", "js:three/car3"]);
        let mixed = Folder::new("mixed", &["bot.js", "car2.js"]);
        assert_eq!(ids(&mixed.at("")), ["js:mixed/bot", "js:mixed/car2", "js:mixed/bot"]);
    }

    #[test]
    fn a_car_without_a_controller_is_an_error_that_names_it() {
        let two = Folder::new("two", &["car1.js", "car2.js"]);
        let e = error(&two.at(""), 3);
        assert!(e.contains("car 3") && e.contains("car3.js") && e.contains("bot.js"), "{e}");
        assert!(load_squad(&two.at(""), 2).is_ok());
    }

    #[test]
    fn a_broken_file_is_not_replaced_by_bot_js() {
        let dir = Folder::new("broken", &["bot.js"]);
        std::fs::write(dir.at("car2.js"), "var RocketBotModule = {{{").unwrap();
        let e = error(&dir.at(""), 3);
        assert!(e.contains("car2") && e.contains("SyntaxError"), "{e}");
    }

    #[test]
    fn a_list_names_one_controller_per_car() {
        let dir = Folder::new("list", &["a/bot.js", "b/bot.js", "c.js"]);
        let (a, b, c) = (dir.at("a/bot.js"), dir.at("b/bot.js"), dir.at("c.js"));
        assert_eq!(ids(&format!("{c}, native:aerial,{c}")), ["js:c", "native:aerial", "js:c"]);
        assert_eq!(ids(&format!("{a},{b},{a}")), ["js:bot", "js:bot#2", "js:bot"]);
        assert!(error(&format!("{a},{b}"), 3).contains("2 controllers for a team of 3"));
    }

    #[test]
    fn faults_name_the_file_of_the_car() {
        let dir = Folder::new("faults", &["bot.js"]);
        std::fs::write(dir.at("car1.js"), "var RocketBotModule = { bot: { reset() {\n  nope(); }, step() {} } };").unwrap();
        let meta = MatchMeta {
            match_id: "m".into(),
            team: rocket_bench_protocol::Team::Blue,
            car_id: 1,
            bot_hz: 30,
            mode: "match".into(),
            seed: 1,
        };
        let e = load_car(&dir.at(""), 0, 3).unwrap().reset(&meta).unwrap_err();
        assert!(e.message.contains("car1.js:2"), "{}", e.message);
    }
}
