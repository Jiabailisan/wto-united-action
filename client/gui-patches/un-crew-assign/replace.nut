  function canAssignToCrew(country) {
    if (country == "country_un")
      return this.canUseByPlayer()
    return getUnitCountry(this) == country && this.canUseByPlayer()
  }
