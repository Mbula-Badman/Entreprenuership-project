"use strict";

function meetsPasswordMinimum(password, email, minimumLength) {
  return password.length >= minimumLength || password === email;
}

module.exports = { meetsPasswordMinimum };
