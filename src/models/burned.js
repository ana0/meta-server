import { DataTypes } from "sequelize";

import db from "../database";

const Burned = db.define("burned", {
  id: {
    type: DataTypes.INTEGER,
    allowNull: false,
    primaryKey: true,
    autoIncrement: true,
  },
  email: {
    type: DataTypes.STRING,
    allowNull: false,
  },
  tokenId: {
    type: DataTypes.INTEGER,
    allowNull: false,
  },
  address: {
    type: DataTypes.STRING,
  },
  country: {
    type: DataTypes.STRING,
  },
}, {
  // The migration creates "burned"; without this Sequelize pluralises the
  // model name and queries "burneds", which does not exist.
  tableName: "burned",
});

export default Burned;
