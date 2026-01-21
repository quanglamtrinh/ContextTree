use rusqlite::{Connection, Result};
use std::path::Path;

pub mod schema;

pub struct Database {
    conn: Connection,
}

impl Database {
    pub fn new(db_path: &Path) -> Result<Self> {
        let conn = Connection::open(db_path)?;
        Ok(Database { conn })
    }

    pub fn initialize(&self) -> Result<()> {
        schema::create_tables(&self.conn)?;
        Ok(())
    }

    pub fn get_connection(&self) -> &Connection {
        &self.conn
    }
}
