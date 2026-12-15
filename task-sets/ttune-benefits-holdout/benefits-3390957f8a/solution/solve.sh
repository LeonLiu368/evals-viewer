#!/bin/bash
# The reference answer, for Harbor's Oracle agent. It never enters the agent's image.
cat > /app/answer.json <<'EOF'
{
  "eitc": {
    "annual_amount": 0,
    "eligible": false
  },
  "explanation": "Reference answer.",
  "medicaid": {
    "eligible_members": [
      "Kofi",
      "Keisha"
    ],
    "unknown_members": []
  },
  "missing_information": [
    {
      "document": "lease_rent_page",
      "member": null
    }
  ],
  "snap": {
    "eligible": false,
    "monthly_benefit": 0
  },
  "wic": {
    "eligible_members": [
      "Linh",
      "Kofi",
      "Keisha"
    ],
    "unknown_members": []
  }
}
EOF
