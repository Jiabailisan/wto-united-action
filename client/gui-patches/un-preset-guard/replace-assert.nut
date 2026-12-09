  if (blk == null) {
    if (countryId == "country_un")
      return false
    script_net_assert_once("attempt_save_not_valid_presets", "Attempt save not valid presets")
    return false
  }
